const Station = require("../models/Station");
const Trip = require("../models/Trip");
const Seat = require("../models/Seat");
const Booking = require("../models/Booking");
const { sendEmail, sendTicketEmail } = require("../services/emailService");
const QRCode = require("qrcode");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const axios = require("axios");
const User = require("../models/User"); // ✅ adjust path if needed
const sendRes = (
  res,
  { success = true, msg = "", data = null, status = 200 },
) => {
  return res.status(status).json({
    success,
    msg,
    data,
  });
};
// البحث عن الرحلات من يوم حتى 30 يوم بعده
exports.searchTrips = async (req, res) => {
  try {
    const { from, to, date } = req.query;

    if (!from || !to || !date) {
      return res
        .status(400)
        .json({ success: false, msg: "from, to, and date are required" });
    }

    // بداية ونهاية اليوم
    const startDate = new Date(date);
    startDate.setHours(0, 0, 0, 0);

    const endDate = new Date(date);
    endDate.setHours(23, 59, 59, 999);

    const trip = await Trip.findOne({
      fromStation: from,
      toStation: to,
      departureDate: { $gte: startDate, $lte: endDate },
      deleted: false,
      status: "scheduled",
    })
      .populate("train fromStation toStation routeStops.station")
      .sort({ departureDate: 1 })
      .lean();

    if (!trip) {
      return res.json({ success: false, msg: "No trip found for this date" });
    }

    return res.json({
      success: true,
      msg: "Trip fetched successfully",
      data: trip,
    });
  } catch (err) {
    return res.status(500).json({ success: false, msg: err.message });
  }
};
// tirps if it's time is gonna leave already so after midnieght create anothre one and insert at the least of the tirps
exports.getTripRoute = async (req, res) => {
  try {
    const { tripId } = req.params;

    // =========================================
    // VALIDATION
    // =========================================
    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return sendRes(res, {
        success: false,
        msg: "Invalid trip ID",
        data: null,
        status: 400,
      });
    }

    // =========================================
    // FIND TRIP
    // =========================================
    const trip = await Trip.findOne({
      _id: tripId,
      deleted: false,
      archived: false,
    })
      .populate("fromStation", "name displayName")
      .populate("toStation", "name displayName")
      .populate("train", "name number type")
      .populate("routeStops.station", "name displayName")
      .lean();

    if (!trip) {
      return sendRes(res, {
        success: false,
        msg: "Trip not found",
        data: null,
        status: 404,
      });
    }

    // =========================================
    // BUILD ROUTE
    // =========================================
    const route = [
      {
        type: "start",
        station: {
          id: trip.fromStation?._id,
          name: trip.fromStation?.displayName || trip.fromStation?.name,
        },
        departureTime: trip.departureDate,
      },

      ...(trip.routeStops || [])
        .filter((s) => s.station)
        .sort((a, b) => new Date(a.arrivalTime) - new Date(b.arrivalTime))
        .map((s) => ({
          type: "stop",
          station: {
            id: s.station?._id,
            name: s.station?.displayName || s.station?.name,
          },
          arrivalTime: s.arrivalTime,
          departureTime: s.departureTime,
        })),

      {
        type: "end",
        station: {
          id: trip.toStation?._id,
          name: trip.toStation?.displayName || trip.toStation?.name,
        },
        arrivalTime: trip.arrivalDate,
      },
    ];

    // =========================================
    // RESPONSE
    // =========================================
    return sendRes(res, {
      success: true,
      msg: "Route fetched",
      data: {
        tripId,
        train: {
          id: trip.train?._id,
          number: trip.train?.number,
          type: trip.train?.type,
        },
        durationMinutes: trip.durationMinutes,
        stopsCount: route.length,
        route,
      },
    });
  } catch (err) {
    return sendRes(res, {
      success: false,
      msg: err.message,
      data: null,
      status: 500,
    });
  }
};

exports.getAllStations = async (req, res) => {
  try {
    // تقدر تضيف باراميترز للفرز أو الفلترة من الـ query
    const { status, country } = req.query;

    const filter = {
      deleted: false,
    };

    if (status) {
      filter.status = status; // "active" أو "inactive"
    }

    if (country) {
      filter.country = country;
    }

    const stations = await Station.find(filter)
      .sort({ priority: -1, name: 1 }) // الأولوية ثم الاسم
      .lean();

    return res.json({
      success: true,
      msg: "Stations fetched successfully",
      count: stations.length,
      data: stations,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      msg: err.message,
    });
  }
};
exports.getSeatsByTrip = async (req, res) => {
  try {
    const { tripId, date } = req.query;

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return res.status(400).json({ success: false, msg: "Invalid trip ID" });
    }

    if (!date) {
      return res.status(400).json({ success: false, msg: "Date is required" });
    }

    const startDate = new Date(date);
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 1); // نفس اليوم فقط

    const trip = await Trip.findOne({
      _id: tripId,
      departureDate: { $gte: startDate, $lt: endDate },
      deleted: false,
    }).populate("train fromStation toStation");

    if (!trip) {
      return res
        .status(404)
        .json({ success: false, msg: "Trip not found for this date" });
    }

    const seats = await Seat.find({ trip: trip._id, deleted: false }).lean();

    const stats = {
      total: seats.length,
      available: seats.filter((s) => s.status === "available").length,
      reserved: seats.filter((s) => s.status === "reserved").length,
      booked: seats.filter((s) => s.status === "booked").length,
    };

    return res.json({
      success: true,
      msg: "Seats fetched",
      data: {
        tripId: trip._id,
        trainId: trip.train._id,
        stats,
        seats,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, msg: err.message });
  }
};

exports.bookOrHoldSeatWithPayment = async (req, res) => {
  const session = await mongoose.startSession();
  let committed = false;

  try {
    session.startTransaction();

    const { tripId, seatId, action, userEmail, transactionId, paid } = req.body;
    // action = "book" أو "hold"
    // paid = true أو false

    if (
      !mongoose.Types.ObjectId.isValid(tripId) ||
      !mongoose.Types.ObjectId.isValid(seatId)
    ) {
      throw new Error("Invalid trip or seat ID");
    }

    const trip = await Trip.findById(tripId).session(session);
    if (!trip || trip.deleted) {
      throw new Error("Trip not found");
    }

    if (new Date(trip.departureDate) <= new Date()) {
      throw new Error("Trip already departed");
    }

    const seat = await Seat.findOne({ _id: seatId, trip: tripId }).session(
      session,
    );
    if (!seat) throw new Error("Seat not found");

    if (seat.status === "booked") throw new Error("Seat already booked");
    if (seat.status === "reserved" && action === "hold")
      throw new Error("Seat already reserved");

    // تحديث حالة المقعد
    seat.status = action === "book" ? "booked" : "reserved";
    seat.reservedBy = userEmail;
    seat.reservedAt = new Date();
    await seat.save({ session });

    // تحقق من الدفع
    let paymentStatus = "unpaid";
    if (paid === true) {
      paymentStatus = "paid";
      if (!transactionId)
        throw new Error("Transaction ID required for paid booking");
    }

    // إنشاء سجل الحجز
    const bookingCode =
      "BOOK_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
    const booking = await Booking.create(
      [
        {
          user: req.user?._id || null,
          trip: tripId,
          seats: [seatId],
          bookingCode,
          paymentStatus,
          transactionId: transactionId || null,
          paidAt: paid ? new Date() : null,
          passengers: [
            {
              name: req.body.passengerName || "Passenger",
              email: userEmail,
              seatId,
              ticketPrice: seat.price,
              ticketCode: "TICKET_" + Date.now(),
            },
          ],
        },
      ],
      { session },
    );

    await session.commitTransaction();
    committed = true;

    return res.json({
      success: true,
      msg: `Seat ${action}ed successfully`,
      data: { seat, booking: booking[0] },
    });
  } catch (err) {
    if (!committed) await session.abortTransaction();
    return res.status(500).json({ success: false, msg: err.message });
  } finally {
    session.endSession();
  }
};

exports.cancelBooking = async (req, res) => {
  const session = await mongoose.startSession();

  let committed = false;

  try {
    session.startTransaction();

    const { id } = req.params;

    const now = new Date();

    const authUserId = req.user?.id || null;

    const authUserEmail = req.user?.email?.toLowerCase().trim() || null;

    const { bookingCode, email, phone } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new Error("Invalid booking id");
    }

    // =========================================
    // GET BOOKING
    // =========================================

    const booking = await Booking.findOne({
      _id: id,
      deleted: false,
    })
      .populate({
        path: "trip",
        populate: [
          {
            path: "fromStation",
            select: "name",
          },
          {
            path: "toStation",
            select: "name",
          },
          {
            path: "train",
            select: "number type",
          },
        ],
      })
      .session(session);

    if (!booking) {
      throw new Error("Booking not found");
    }

    // =========================================
    // VALIDATE BOOKING CODE
    // =========================================

    if (bookingCode && booking.bookingCode !== bookingCode) {
      throw new Error("Invalid booking code");
    }

    // =========================================
    // PREVENT DUPLICATES
    // =========================================

    if (booking.status === "cancelled" || booking.status === "cancelling") {
      throw new Error("Booking already cancelling/cancelled");
    }

    if (
      booking.paymentStatus === "refunded" ||
      booking.paymentStatus === "refund_pending"
    ) {
      throw new Error("Refund already processed");
    }

    // =========================================
    // PREVENT AFTER DEPARTURE
    // =========================================

    if (new Date(booking.trip.departureDate) <= now) {
      throw new Error("Cannot cancel after departure");
    }

    // =========================================
    // LOCK BOOKING
    // =========================================

    booking.status = "cancelling";

    await booking.save({
      session,
    });

    // =========================================
    // REFUND RULE
    // =========================================

    const refundDeadline = new Date(booking.trip.departureDate);

    refundDeadline.setHours(refundDeadline.getHours() - 24);

    const allowRefund = now < refundDeadline;

    const refundTasks = [];

    // =========================================
    // CHECK OWNER
    // =========================================

    const isOwner = authUserId && booking.user?.toString() === authUserId;

    // =========================================
    // OWNER FULL CANCELLATION
    // =========================================

    if (isOwner) {
      await Seat.updateMany(
        {
          _id: {
            $in: booking.seats,
          },

          trip: booking.trip._id,

          status: "booked",

          deleted: false,
        },

        {
          $set: {
            status: "available",

            lockedBy: null,

            lockedUntil: null,

            bookedAt: null,
          },
        },

        { session },
      );

      booking.passengers.forEach((p) => {
        if (!p.cancelled) {
          p.cancelled = true;

          p.cancelledAt = now;

          p.cancelledBy = authUserId;
        }
      });

      booking.status = "cancelled";

      booking.cancelledAt = now;

      if (booking.paymentStatus === "paid" && allowRefund) {
        const amount =
          booking.passengers.reduce((sum, p) => sum + (p.ticketPrice || 0), 0) *
          100;

        refundTasks.push({
          type: "full",

          transactionId: booking.transactionId,

          amount,
        });
      }

      await booking.save({
        session,
      });
    }

    // =========================================
    // GUEST / PASSENGER PARTIAL CANCEL
    // =========================================
    else {
      let passengerIndex = -1;

      if (authUserEmail) {
        passengerIndex = booking.passengers.findIndex(
          (p) => p.email?.toLowerCase().trim() === authUserEmail,
        );
      }

      // guest mode
      if (passengerIndex === -1 && (email || phone)) {
        passengerIndex = booking.passengers.findIndex((p) => {
          const sameEmail =
            email &&
            p.email?.toLowerCase().trim() === email?.toLowerCase().trim();

          const samePhone = phone && p.phone === phone;

          return sameEmail || samePhone;
        });
      }

      if (passengerIndex === -1) {
        throw new Error("Not authorized");
      }

      const passenger = booking.passengers[passengerIndex];

      if (passenger.cancelled) {
        throw new Error("Passenger already cancelled");
      }

      if (passenger.refunded || passenger.refundPending) {
        throw new Error("Refund already processed");
      }

      // release seat
      if (passenger.seatId) {
        await Seat.updateOne(
          {
            _id: passenger.seatId,

            trip: booking.trip._id,

            status: "booked",

            deleted: false,
          },

          {
            $set: {
              status: "available",

              lockedBy: null,

              lockedUntil: null,

              bookedAt: null,
            },
          },

          { session },
        );
      }

      // cancel passenger
      passenger.cancelled = true;

      passenger.cancelledAt = now;

      passenger.cancelledBy = authUserId || null;

      // refund
      if (booking.paymentStatus === "paid" && allowRefund) {
        refundTasks.push({
          type: "partial",

          passengerIndex,

          transactionId: booking.transactionId,

          amount: (passenger.ticketPrice || 0) * 100,
        });
      }

      // if all cancelled
      const activePassengers = booking.passengers.filter((p) => !p.cancelled);

      if (activePassengers.length === 0) {
        booking.status = "cancelled";

        booking.cancelledAt = now;
      }

      await booking.save({
        session,
      });
    }

    // =========================================
    // COMMIT
    // =========================================

    await session.commitTransaction();

    committed = true;

    // =========================================
    // EXECUTE REFUNDS
    // =========================================

    for (const task of refundTasks) {
      const result = await refundPayment(task.transactionId, task.amount);

      if (result.success) {
        // full refund
        if (task.type === "full") {
          await Booking.findByIdAndUpdate(id, {
            paymentStatus: "refund_pending",

            refundRequestedAt: new Date(),
          });
        }

        // partial refund
        else {
          await Booking.updateOne(
            {
              _id: id,
            },

            {
              $set: {
                [`passengers.${task.passengerIndex}.refundPending`]: true,

                [`passengers.${task.passengerIndex}.refundRequestedAt`]:
                  new Date(),

                paymentStatus: "partially_refund_pending",
              },
            },
          );
        }
      } else {
        await Booking.findByIdAndUpdate(id, {
          paymentStatus: "refund_failed",
        });
      }
    }

    // =========================================
    // RESPONSE
    // =========================================

    return sendRes(res, {
      success: true,

      msg: "Cancellation processed",
    });
  } catch (err) {
    if (!committed) {
      await session.abortTransaction();
    }

    console.error("cancelBooking:", err);

    return sendRes(res, {
      success: false,

      msg: err.message,

      status: 500,
    });
  } finally {
    session.endSession();
  }
};

exports.getMyBookById = async (req, res) => {
  try {
    const { id } = req.params;

    const { email, phone } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendRes(res, {
        success: false,
        msg: "Invalid booking id",
        status: 400,
      });
    }

    const authUserId = req.user?.id || null;
    const authUserEmail = req.user?.email?.toLowerCase().trim() || null;

    const booking = await Booking.findOne({
      _id: id,
      deleted: false,
    })
      .populate({
        path: "trip",
        populate: [
          { path: "fromStation", select: "name" },
          { path: "toStation", select: "name" },
          { path: "train", select: "number type" },
        ],
      })
      .populate({
        path: "seats",
        select: "seatNumber classType coach price status",
      })
      .lean();

    if (!booking) {
      return sendRes(res, {
        success: false,
        msg: "Booking not found",
        status: 404,
      });
    }

    const isOwner = authUserId && booking.user?.toString() === authUserId;

    let passengers = booking.passengers || [];

    // =========================================
    // ACCESS CONTROL (same logic as getMyBooks)
    // =========================================
    if (!isOwner) {
      passengers = passengers.filter((p) => {
        const sameEmail =
          email &&
          p.email?.toLowerCase().trim() === email?.toLowerCase().trim();

        const samePhone = phone && p.phone === phone;

        const sameAuthEmail =
          authUserEmail && p.email?.toLowerCase().trim() === authUserEmail;

        return sameEmail || samePhone || sameAuthEmail;
      });

      if (passengers.length === 0) {
        return sendRes(res, {
          success: false,
          msg: "Not authorized to view this booking",
          status: 403,
        });
      }
    }

    return sendRes(res, {
      success: true,
      msg: "Booking fetched successfully",
      data: {
        booking: {
          id: booking._id,
          bookingCode: booking.bookingCode,
          trip: booking.trip,
          seats: booking.seats,
          passengers,
          totalPrice: booking.totalPrice,
          paymentStatus: booking.paymentStatus,
          status: booking.status,
          createdAt: booking.createdAt,
          qrCode: booking.qrCode,
        },
      },
    });
  } catch (err) {
    return sendRes(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};
//todo : get my book by bookingId
//! 7 Methods :
//?----------------
//todo searchTrips
//todo cancelBooking
//todo getMyBooks
//todo holdSeat
//todo getSeatsByTrip
//todo getTripRoute
//todo confirmPayment
//?----------------
