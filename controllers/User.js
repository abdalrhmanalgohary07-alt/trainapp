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
const sendRes = (res, status, success, msg, data = null) => {
  res.status(status).json({ success, msg, data });
};

exports.searchTrips = async (req, res) => {
  try {
    const { from, to, date, page = 1, limit = 10, classType } = req.query;

    if (!from || !to) {
      return sendRes(res, 400, false, "from & to required");
    }

    if (
      !mongoose.Types.ObjectId.isValid(from) ||
      !mongoose.Types.ObjectId.isValid(to)
    ) {
      return sendRes(res, 400, false, "Invalid station IDs");
    }

    const fromId = new mongoose.Types.ObjectId(from);
    const toId = new mongoose.Types.ObjectId(to);

    const pageNum = Number(page);
    const limitNum = Number(limit);

    let dateMatch = {};
    if (date) {
      const start = new Date(`${date}T00:00:00.000Z`);
      const end = new Date(`${date}T23:59:59.999Z`);

      if (isNaN(start) || isNaN(end)) {
        return sendRes(res, 400, false, "Invalid date");
      }

      dateMatch = {
        departureDate: { $gte: start, $lte: end },
      };
    }

    let classFilter = [];
    if (classType) {
      classFilter = Array.isArray(classType) ? classType : [classType];
    }

    const result = await Trip.aggregate([
      {
        $match: {
          fromStation: fromId,
          toStation: toId,
          status: "scheduled",
          $or: [
            { deleted: false }, // ✅ الرحلات الجديدة
            { deleted: { $exists: false } }, // ✅ الرحلات القديمة
          ],
          ...dateMatch,
        },
      },
      {
        $lookup: {
          from: "seats",
          localField: "_id",
          foreignField: "trip",
          as: "seats",
        },
      },
      {
        $addFields: {
          totalSeats: { $size: "$seats" },
          availableSeats: {
            $size: {
              $filter: {
                input: "$seats",
                as: "s",
                cond: { $eq: ["$$s.status", "available"] },
              },
            },
          },
        },
      },
      ...(classFilter.length
        ? [
            {
              $addFields: {
                filteredSeats: {
                  $filter: {
                    input: "$seats",
                    as: "s",
                    cond: {
                      $and: [
                        { $in: ["$$s.classType", classFilter] },
                        { $eq: ["$$s.status", "available"] },
                      ],
                    },
                  },
                },
              },
            },
            {
              $match: {
                "filteredSeats.0": { $exists: true },
              },
            },
          ]
        : []),
      {
        $lookup: {
          from: "trains",
          localField: "train",
          foreignField: "_id",
          as: "train",
        },
      },
      { $unwind: "$train" },
      {
        $lookup: {
          from: "stations",
          localField: "fromStation",
          foreignField: "_id",
          as: "fromStation",
        },
      },
      { $unwind: "$fromStation" },
      {
        $lookup: {
          from: "stations",
          localField: "toStation",
          foreignField: "_id",
          as: "toStation",
        },
      },
      { $unwind: "$toStation" },
      {
        $facet: {
          data: [
            { $sort: { departureDate: 1 } },
            { $skip: (pageNum - 1) * limitNum },
            { $limit: limitNum },
          ],
          totalCount: [{ $count: "count" }],
        },
      },
    ]);

    const trips = result[0].data;
    const total = result[0].totalCount[0]?.count || 0;

    const formatTime = (d) =>
      new Date(d).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      });

    const formattedTrips = trips.map((trip) => {
      const durationMs =
        new Date(trip.arrivalDate) - new Date(trip.departureDate);

      return {
        tripId: trip._id,
        trainNumber: trip.train?.number,
        trainType: trip.train?.type,
        from: trip.fromStation?.name,
        to: trip.toStation?.name,
        departureTime: formatTime(trip.departureDate),
        arrivalTime: formatTime(trip.arrivalDate),
        duration: `${Math.floor(durationMs / 3600000)}h ${Math.floor(
          (durationMs % 3600000) / 60000,
        )}m`,
        price: trip.price,
        availableTickets: trip.availableSeats,
        totalSeats: trip.totalSeats,
      };
    });

    return sendRes(res, 200, true, "Trips fetched", {
      trips: formattedTrips,
      pagination: {
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    console.error("SEARCH ERROR:", err);
    return sendRes(res, 500, false, "Error fetching trips");
  }
};
// done !
exports.getTripRoute = async (req, res) => {
  try {
    const { tripId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return sendRes(res, 400, false, "Invalid tripId");
    }

    const trip = await Trip.findOne({
      _id: tripId,
      $or: [
        { deleted: false }, // ✅ الرحلات الجديدة
        { deleted: { $exists: false } }, // ✅ الرحلات القديمة
      ],
    })
      .populate("fromStation toStation train")
      .populate("stops.station", "name")
      .lean();

    if (!trip) {
      return sendRes(res, 404, false, "Trip not found");
    }

    const route = [
      trip.fromStation && { name: trip.fromStation.name },
      ...(trip.stops || [])
        .filter((s) => s.station)
        .sort((a, b) => new Date(a.arrivalTime) - new Date(b.arrivalTime))
        .map((s) => ({
          name: s.station.name,
          arrivalTime: s.arrivalTime,
          departureTime: s.departureTime,
        })),
      trip.toStation && { name: trip.toStation.name },
    ].filter(Boolean);

    return sendRes(res, 200, true, "Route fetched", {
      tripId,
      stopsCount: route.length, // ✅ عدد المحطات في المسار
      stops: route,
    });
  } catch (err) {
    return sendRes(res, 500, false, "Server error");
  }
}; //  done !

exports.getAllStations = async (req, res) => {
  try {
    const stations = await Station.find({
      status: "active",
      $or: [
        { deleted: false }, // ✅ المحطات الجديدة
        { deleted: { $exists: false } }, // ✅ المحطات القديمة
      ],
    })
      .select("_id name")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: stations.length, // ✅ عدد المحطات
      msg: "Stations fetched successfully",
      data: stations.map((s) => ({
        id: s._id,
        name: s.name,
      })),
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      msg: "Server error",
      error: err.message,
    });
  }
}; //  done !

exports.getSeatsByTrip = async (req, res) => {
  try {
    const { tripId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return sendRes(res, 400, false, "Invalid tripId");
    }

    // 🔥 optional filter by class
    const { classType } = req.query;

    const seatQuery = {
      trip: tripId,
      $or: [
        { deleted: false }, // ✅ المقاعد الجديدة
        { deleted: { $exists: false } }, // ✅ المقاعد القديمة
      ],
    };

    if (classType) {
      seatQuery.classType = classType;
    }

    const seats = await Seat.find(seatQuery).sort({ seatNumber: 1 }).lean();

    const formattedSeats = seats.map((seat) => ({
      seatId: seat._id,
      number: seat.seatNumber,
      status: seat.status,
      classType: seat.classType,
      price: seat.price || 0,
      row: Math.ceil(seat.seatNumber / 4),
      position:
        seat.seatNumber % 4 === 1
          ? "window"
          : seat.seatNumber % 4 === 2
            ? "aisle"
            : seat.seatNumber % 4 === 3
              ? "aisle"
              : "window",
    }));

    return sendRes(res, 200, true, "Seats fetched", {
      tripId,
      totalSeats: formattedSeats.length, // ✅ عدد المقاعد
      seats: formattedSeats,
    });
  } catch (err) {
    console.error(err);
    return sendRes(res, 500, false, "Server error");
  }
}; //  done !

exports.holdSeat = async (req, res) => {
  try {
    const { seatId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(seatId)) {
      return sendRes(res, 400, false, "Invalid seatId");
    }

    const now = new Date();

    // ✅ limit holds per user
    const activeHolds = await Seat.countDocuments({
      reservedBy: req.user.id,
      status: "reserved",
      expireAt: { $gt: now },
      $or: [
        { deleted: false }, // ✅ الكراسي الجديدة
        { deleted: { $exists: false } }, // ✅ الكراسي القديمة
      ],
    });

    if (activeHolds >= 5) {
      return sendRes(res, 400, false, "Hold limit reached (max 5)");
    }

    const seat = await Seat.findOneAndUpdate(
      {
        _id: seatId,
        status: { $ne: "booked" },
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
        $or: [
          { status: "available" },
          { status: "reserved", expireAt: { $lte: now } },
          { status: "reserved", reservedBy: req.user.id },
        ],
      },
      {
        $set: {
          status: "reserved",
          reservedBy: req.user.id,
          reservedAt: now,
          expireAt: new Date(now.getTime() + 5 * 60 * 1000), // 5 دقائق
        },
      },
      { new: true },
    ).lean();

    if (!seat) {
      return sendRes(res, 400, false, "Seat not available");
    }

    return sendRes(res, 200, true, "Seat held", {
      seatId: seat._id,
      status: seat.status,
      expiresAt: seat.expireAt,
    });
  } catch (err) {
    return sendRes(res, 500, false, "Server error");
  }
};
// done !

// exports.processAndConfirmPayment = async (req, res) => {
//   const session = await mongoose.startSession();
//   let committed = false;

//   try {
//     session.startTransaction();

//     const { seatIds, passengers, transactionId } = req.body;

//     // ✅ VALIDATION
//     if (!seatIds || !Array.isArray(seatIds) || seatIds.length === 0) {
//       throw new Error("seatIds required");
//     }
//     if (!passengers || !Array.isArray(passengers)) {
//       throw new Error("Passengers array required");
//     }
//     if (passengers.length !== seatIds.length) {
//       throw new Error("Passengers must match number of seats");
//     }
//     for (const p of passengers) {
//       if (!p.name) throw new Error("Passenger name required");
//     }
//     if (!transactionId) {
//       throw new Error("Transaction ID required");
//     }

//     const now = new Date();

//     // 🔒 GET SEATS
//     const seats = await Seat.find({
//       _id: { $in: seatIds },
//       $or: [{ deleted: false }, { deleted: { $exists: false } }],
//     }).session(session);

//     if (seats.length !== seatIds.length) throw new Error("Invalid seats");

//     const tripId = seats[0].trip.toString();
//     if (!seats.every((s) => s.trip.toString() === tripId)) {
//       throw new Error("Seats must belong to same trip");
//     }

//     for (const s of seats) {
//       if (s.status === "booked")
//         throw new Error(`Seat ${s.seatNumber} already booked`);
//       if (s.status === "reserved") {
//         if (s.expireAt < now)
//           throw new Error(`Seat ${s.seatNumber} reservation expired`);
//         if (s.reservedBy?.toString() !== req.user.id) {
//           throw new Error(`Seat ${s.seatNumber} reserved by another user`);
//         }
//       }
//     }

//     // 💰 PRICE CHECK
//     const totalPrice = seats.reduce((sum, s) => sum + (s.price || 0), 0);

//     // 🔥 ATOMIC UPDATE (BOOK SEATS)
//     const updated = await Seat.updateMany(
//       {
//         _id: { $in: seatIds },
//         $or: [{ deleted: false }, { deleted: { $exists: false } }],
//         $or: [
//           { status: "available" },
//           {
//             status: "reserved",
//             reservedBy: req.user.id,
//             expireAt: { $gt: now },
//           },
//         ],
//       },
//       {
//         $set: {
//           status: "booked",
//           reservedBy: null,
//           expireAt: null,
//           bookedAt: now,
//         },
//       },
//       { session },
//     );

//     if (updated.modifiedCount !== seatIds.length) {
//       throw new Error("Some seats not available");
//     }

//     // 🎟️ CREATE BOOKING
//     const bookingCode = "BOOK_" + Date.now();
//     const [booking] = await Booking.create(
//       [
//         {
//           user: req.user.id,
//           trip: tripId,
//           seats: seatIds,
//           bookingCode,
//           passengers: passengers.map((p, i) => ({
//             name: p.name,
//             age: p.age || null,
//             gender: p.gender || null,
//             nationalId: p.nationalId || null,
//             phone: p.phone || null,
//             email: p.email?.toLowerCase().trim() || null,
//             seatId: seatIds[i],
//             ticketPrice: seats[i].price || 0,
//             ticketCode: "TICKET_" + seatIds[i] + "_" + Date.now(),
//           })),
//           paymentStatus: "paid",
//           transactionId,
//           paidAt: now,
//           deleted: false,
//         },
//       ],
//       { session },
//     );

//     // 🎫 QR
//     const qrToken = jwt.sign(
//       { bookingId: booking._id },
//       process.env.QR_SECRET,
//       { expiresIn: "6h" },
//     );
//     booking.qrCode = await QRCode.toDataURL(qrToken);
//     await booking.save({ session });

//     // 📧 SEND EMAIL (اختياري)
//     await sendTicketEmail(req.user.email, booking);

//     await User.findByIdAndUpdate(
//       req.user.id,
//       { $push: { history: booking._id } },
//       { session },
//     );

//     await session.commitTransaction();
//     committed = true;

//     return sendRes(res, 200, true, "Booking confirmed", {
//       booking: {
//         id: booking._id,
//         trip: booking.trip,
//         seats: booking.seats,
//         passengers: booking.passengers,
//         totalPrice,
//         bookingCode,
//         transactionId,
//         qrCode: booking.qrCode,
//       },
//     });
//   } catch (err) {
//     if (!committed) await session.abortTransaction();
//     console.error("PROCESS+CONFIRM ERROR:", err);
//     return sendRes(res, 500, false, err.message);
//   } finally {
//     session.endSession();
//   }
// };
// exports.processAndConfirmPayment = async (req, res) => {
//   const session = await mongoose.startSession();
//   let committed = false;

//   try {
//     session.startTransaction();

//     const { seatIds, passengers } = req.body;

//     if (!seatIds || !Array.isArray(seatIds) || seatIds.length === 0) {
//       throw new Error("seatIds required");
//     }

//     if (!passengers || !Array.isArray(passengers)) {
//       throw new Error("Passengers array required");
//     }

//     if (passengers.length !== seatIds.length) {
//       throw new Error("Passengers must match number of seats");
//     }

//     for (const p of passengers) {
//       if (!p.name) throw new Error("Passenger name required");
//     }

//     const now = new Date();
//     const expireAt = new Date(Date.now() + 30 * 60 * 1000);

//     const seats = await Seat.find({
//       _id: { $in: seatIds },
//       $or: [{ deleted: false }, { deleted: { $exists: false } }],
//     }).session(session);

//     if (seats.length !== seatIds.length) {
//       throw new Error("Invalid seats");
//     }

//     const tripId = seats[0].trip.toString();

//     if (!seats.every((s) => s.trip.toString() === tripId)) {
//       throw new Error("Seats must belong to same trip");
//     }

//     for (const s of seats) {
//       if (s.status === "booked") {
//         throw new Error(`Seat ${s.seatNumber} already booked`);
//       }

//       if (s.status === "reserved") {
//         if (s.expireAt && s.expireAt < now) continue;

//         if (s.reservedBy?.toString() !== req.user.id) {
//           throw new Error(`Seat ${s.seatNumber} reserved by another user`);
//         }
//       }
//     }

//     const totalPrice = seats.reduce((sum, s) => sum + (s.price || 0), 0);

//     const updated = await Seat.updateMany(
//       {
//         _id: { $in: seatIds },
//         status: { $ne: "booked" },
//         $or: [
//           { status: "available" },
//           {
//             status: "reserved",
//             reservedBy: req.user.id,
//             expireAt: { $gt: now },
//           },
//           {
//             status: "reserved",
//             expireAt: { $lte: now },
//           },
//         ],
//       },
//       {
//         $set: {
//           status: "reserved",
//           reservedBy: req.user.id,
//           expireAt,
//         },
//       },
//       { session },
//     );

//     if (updated.modifiedCount !== seatIds.length) {
//       throw new Error("Some seats not available");
//     }

//     const bookingCode = "BOOK_" + Date.now();

//     const [booking] = await Booking.create(
//       [
//         {
//           user: req.user.id,
//           email: req.user.email, // ✅ مهم للويبهوك
//           trip: tripId,
//           seats: seatIds,
//           bookingCode,
//           passengers: passengers.map((p, i) => ({
//             name: p.name,
//             age: p.age || null,
//             gender: p.gender || null,
//             nationalId: p.nationalId || null,
//             phone: p.phone || null,
//             email: p.email?.toLowerCase().trim() || null,
//             seatId: seatIds[i],
//             ticketPrice: seats[i].price || 0,
//             ticketCode: "TICKET_" + seatIds[i] + "_" + Date.now(),
//           })),
//           paymentStatus: "pending",
//           transactionId: null,
//           paidAt: null,
//           expiresAt: expireAt,
//           qrCode: null, // ❌ مفيش QR هنا
//           deleted: false,
//         },
//       ],
//       { session },
//     );

//     await User.findByIdAndUpdate(
//       req.user.id,
//       { $push: { history: booking._id } },
//       { session },
//     );

//     await session.commitTransaction();
//     committed = true;

//     return sendRes(res, 200, true, "Booking created (pending payment)", {
//       booking: {
//         id: booking._id,
//         totalPrice,
//         bookingCode,
//         paymentStatus: booking.paymentStatus,
//         expiresAt: expireAt,
//       },
//     });
//   } catch (err) {
//     if (!committed) await session.abortTransaction();
//     console.error("BOOKING ERROR:", err);
//     return sendRes(res, 500, false, err.message);
//   } finally {
//     session.endSession();
//   }
// };
exports.confirmPayment = async (req, res) => {
  const session = await mongoose.startSession();
  let committed = false;

  const SKIP_PAYMENT = process.env.SKIP_PAYMENT === "true";

  try {
    session.startTransaction();

    let { seatIds, passengers, transactionId } = req.body;

    // 🔴 VALIDATION
    if (!seatIds || !Array.isArray(seatIds) || seatIds.length === 0) {
      throw new Error("seatIds required");
    }
    if (!passengers || !Array.isArray(passengers)) {
      throw new Error("Passengers array required");
    }
    if (passengers.length !== seatIds.length) {
      throw new Error("Passengers must match number of seats");
    }
    for (const p of passengers) {
      if (!p.name) throw new Error("Passenger name required");
    }
    if (!transactionId && !SKIP_PAYMENT) {
      throw new Error("Transaction ID required");
    }
    if (SKIP_PAYMENT && !transactionId) {
      transactionId = "TEST_" + Date.now();
    }

    const now = new Date();

    // 🚨 prevent replay attack
    if (!SKIP_PAYMENT) {
      const existingBooking = await Booking.findOne({ transactionId }).session(
        session,
      );
      if (existingBooking) throw new Error("Transaction already used");
    }

    // 🔒 GET SEATS
    const seats = await Seat.find({ _id: { $in: seatIds } }).session(session);
    if (seats.length !== seatIds.length) throw new Error("Invalid seats");

    // 🚨 same trip check
    const tripId = seats[0].trip.toString();
    if (!seats.every((s) => s.trip.toString() === tripId)) {
      throw new Error("Seats must belong to same trip");
    }

    // 🔥 VALIDATION (availability)
    for (const s of seats) {
      if (s.status === "booked")
        throw new Error(`Seat ${s.seatNumber} already booked`);
      if (s.status === "reserved") {
        if (s.expireAt < now)
          throw new Error(`Seat ${s.seatNumber} reservation expired`);
        if (s.reservedBy?.toString() !== req.user.id) {
          throw new Error(`Seat ${s.seatNumber} reserved by another user`);
        }
      }
    }

    // 💰 PRICE
    const totalPrice = seats.reduce((sum, s) => sum + s.price, 0);

    // 💳 PAYMENT CHECK
    if (!SKIP_PAYMENT) {
      const auth = await axios.post(
        "https://accept.paymob.com/api/auth/tokens",
        {
          api_key: process.env.PAYMOB_API_KEY,
        },
      );
      const token = auth.data.token;

      const trx = await axios.get(
        `https://accept.paymob.com/api/acceptance/transactions/${transactionId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      const payment = trx.data;
      if (!payment || !payment.success || payment.pending)
        throw new Error("Payment not valid");
      if (payment.amount_cents !== totalPrice * 100)
        throw new Error("Amount mismatch");
    } else {
      console.log("⚠️ TEST MODE: Payment skipped");
    }

    // 🔥 ATOMIC UPDATE (BOOK SEATS)
    const updated = await Seat.updateMany(
      {
        _id: { $in: seatIds },
        $or: [
          { status: "available" },
          {
            status: "reserved",
            reservedBy: req.user.id,
            expireAt: { $gt: now },
          },
        ],
      },
      {
        $set: {
          status: "booked",
          reservedBy: null,
          expireAt: null,
          bookedAt: now,
        },
      },
      { session },
    );
    if (updated.modifiedCount !== seatIds.length)
      throw new Error("Some seats are no longer available");

    // 🎟️ CREATE BOOKING
    const bookingCode = "BOOK_" + Date.now(); // كود رئيسي للحجز

    const [booking] = await Booking.create(
      [
        {
          user: req.user.id,
          trip: tripId,
          seats: seatIds,
          bookingCode, // 🔥 الكود الرئيسي

          passengers: passengers.map((p, i) => {
            const seatId = seatIds[i];
            if (!mongoose.Types.ObjectId.isValid(seatId))
              throw new Error("Invalid seat mapping");

            return {
              name: p.name,
              age: p.age || null,
              gender: p.gender || null,
              nationalId: p.nationalId || null,
              phone: p.phone || null,
              email: p.email?.toLowerCase().trim() || null,
              seatId,
              ticketPrice: seats[i].price, // 🔥 سعر التذكرة
              ticketCode: "TICKET_" + seatId + "_" + Date.now(), // 🔥 كود فردي لكل راكب
            };
          }),

          paymentStatus: "paid",
          transactionId,
          paidAt: now,
        },
      ],
      { session },
    );

    // 🎫 QR
    const qrToken = jwt.sign(
      { bookingId: booking._id },
      process.env.QR_SECRET,
      { expiresIn: "6h" },
    );
    booking.qrCode = await QRCode.toDataURL(qrToken);
    await booking.save({ session });

    // 🗂️ USER HISTORY
    await User.findByIdAndUpdate(
      req.user.id,
      { $push: { history: booking._id } },
      { session },
    );

    // ✅ COMMIT
    await session.commitTransaction();
    committed = true;

    // 📧 EMAIL
    const emails = passengers
      .map((p) => p.email)
      .filter((email) => email && email.trim() !== "");
    if (emails.length === 0 && req.user?.email) emails.push(req.user.email);

    if (emails.length > 0) {
      try {
        await sendTicketEmail(emails.join(","), {
          userName: req.user?.name || "Passenger",
          seatNumbers: seats.map((s) => s.seatNumber),
          passengers,
          totalPrice,
          qrCode: booking.qrCode,
          bookingCode, // 🔥 الكود الرئيسي يظهر في الإيميل
        });
      } catch (emailErr) {
        console.error("❌ Email failed:", emailErr.message);
      }
    }

    return sendRes(res, 200, true, "Booking confirmed", {
      booking: {
        id: booking._id,
        trip: booking.trip,
        seats: booking.seats,
        passengers: booking.passengers,
        totalPrice,
        bookingCode, // 🔥 الكود الرئيسي في الرد
      },
    });
  } catch (err) {
    if (!committed) await session.abortTransaction();
    console.error("CONFIRM PAYMENT ERROR:", err);
    return sendRes(res, 500, false, err.message);
  } finally {
    session.endSession();
  }
};
// new
// exports.paymobWebhook = async (req, res) => {
//   try {
//     const data = req.body;

//     const isSuccess =
//       data?.obj?.success === true && data?.obj?.is_auth === true;

//     const transactionId = data?.obj?.id;
//     const bookingId = data?.obj?.order?.merchant_order_id;

//     if (!bookingId || !transactionId) {
//       return res.sendStatus(400);
//     }

//     const booking = await Booking.findOne({
//       _id: bookingId,
//     });

//     if (!booking) return res.sendStatus(200);

//     // ✅ منع التكرار (idempotent)
//     if (booking.paymentStatus === "paid") {
//       return res.sendStatus(200);
//     }

//     if (booking.expiresAt < new Date()) {
//       return res.sendStatus(200);
//     }

//     // 🔄 تحديث الحالة
//     booking.paymentStatus = isSuccess ? "paid" : "failed";
//     booking.transactionId = transactionId;
//     booking.paidAt = isSuccess ? new Date() : null;

//     if (isSuccess) {
//       const result = await Seat.updateMany(
//         {
//           _id: { $in: booking.seats },
//           status: "reserved",
//           reservedBy: booking.user,
//         },
//         {
//           $set: {
//             status: "booked",
//             reservedBy: null,
//             expireAt: null,
//           },
//         },
//       );

//       if (result.modifiedCount !== booking.seats.length) {
//         console.warn("Seat mismatch after payment");
//       }

//       // ✅ QR بعد الدفع فقط
//       const qrToken = jwt.sign(
//         { bookingId: booking._id },
//         process.env.QR_SECRET,
//         { expiresIn: "6h" },
//       );

//       booking.qrCode = await QRCode.toDataURL(qrToken);

//       // ✅ Email بعد الدفع فقط
//       await sendTicketEmail(booking.email, booking);
//     } else {
//       await Seat.updateMany(
//         { _id: { $in: booking.seats } },
//         {
//           $set: {
//             status: "available",
//             reservedBy: null,
//             expireAt: null,
//           },
//         },
//       );
//     }

//     await booking.save();

//     return res.sendStatus(200);
//   } catch (err) {
//     console.error("WEBHOOK ERROR:", err);
//     return res.sendStatus(500);
//   }
// };

// done !
async function refundPayment(transactionId, amountCents) {
  try {
    if (!transactionId || !amountCents) {
      throw new Error("Missing refund data");
    }

    const auth = await axios.post("https://accept.paymob.com/api/auth/tokens", {
      api_key: process.env.PAYMOB_API_KEY,
    });

    const token = auth.data.token;

    const res = await axios.post(
      "https://accept.paymob.com/api/acceptance/void_refund/refund",
      {
        transaction_id: transactionId,
        amount_cents: amountCents,
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    console.log("Refund response:", res.data);

    if (!res.data || res.data.error_occured) {
      throw new Error("Refund rejected by Paymob");
    }

    return {
      success: true,
      data: res.data,
    };
  } catch (err) {
    console.error("❌ Refund failed:", err.response?.data || err.message);

    return {
      success: false,
      error: err.message,
    };
  }
}

exports.cancelBooking = async (req, res) => {
  const session = await mongoose.startSession();
  let committed = false;

  try {
    session.startTransaction();

    const { id } = req.params;
    const userId = req.user.id;
    const userEmail = req.user.email?.toLowerCase();
    const now = new Date();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new Error("Invalid booking id");
    }

    const booking = await Booking.findOne({
      _id: id,
      deleted: false,
    })
      .populate("trip")
      .session(session);

    if (!booking) throw new Error("Booking not found");

    // 🔒 Lock
    if (booking.status === "cancelled" || booking.status === "cancelling") {
      throw new Error("Already cancelling/cancelled");
    }

    if (
      booking.paymentStatus === "refunded" ||
      booking.paymentStatus === "refund_pending"
    ) {
      throw new Error("Refund already in progress or completed");
    }

    booking.status = "cancelling";
    await booking.save({ session });

    // 🚫 بعد الرحلة
    if (new Date(booking.trip.departureDate) <= now) {
      throw new Error("Cannot cancel after trip departure");
    }

    const refundDeadline = new Date(booking.trip.departureDate);
    refundDeadline.setHours(refundDeadline.getHours() - 24);
    const allowRefund = now < refundDeadline;

    let refundTasks = [];

    // =========================================================
    // 👤 OWNER → FULL CANCEL
    // =========================================================
    if (booking.user.toString() === userId) {
      // 🎯 release seats
      await Seat.updateMany(
        {
          _id: { $in: booking.seats },
          status: "booked",
          trip: booking.trip._id,
          deleted: false,
        },
        {
          $set: {
            status: "available",
            reservedBy: null,
            expireAt: null,
            bookedAt: null,
          },
        },
        { session },
      );

      // 💰 refund
      if (booking.paymentStatus === "paid" && allowRefund) {
        const amount =
          booking.passengers.reduce((sum, p) => sum + (p.ticketPrice || 0), 0) *
          100;

        refundTasks.push({
          transactionId: booking.transactionId,
          amount,
          type: "full",
        });
      }

      booking.status = "cancelled";
      booking.cancelledAt = now;

      booking.passengers.forEach((p) => {
        if (!p.cancelled) {
          p.cancelled = true;
          p.cancelledAt = now;
          p.cancelledBy = userId;
        }
      });

      await booking.save({ session });
    }

    // =========================================================
    // 👥 PASSENGER → PARTIAL CANCEL
    // =========================================================
    else {
      const index = booking.passengers.findIndex(
        (p) => p.email?.toLowerCase() === userEmail,
      );

      if (index === -1) throw new Error("Not authorized");

      const passenger = booking.passengers[index];

      if (passenger.cancelled) {
        throw new Error("Already cancelled");
      }

      if (passenger.refunded || passenger.refundPending) {
        throw new Error("Refund already processed");
      }

      const seatId = passenger.seatId;

      if (seatId) {
        await Seat.updateOne(
          {
            _id: seatId,
            status: "booked",
            trip: booking.trip._id,
            deleted: false,
          },
          {
            $set: {
              status: "available",
              reservedBy: null,
              expireAt: null,
              bookedAt: null,
            },
          },
          { session },
        );
      }

      passenger.cancelled = true;
      passenger.cancelledAt = now;
      passenger.cancelledBy = userId;

      if (booking.paymentStatus === "paid" && allowRefund) {
        const amount = (passenger.ticketPrice || 0) * 100;

        refundTasks.push({
          transactionId: booking.transactionId,
          amount,
          passengerIndex: index,
          type: "partial",
        });
      }

      const active = booking.passengers.filter((p) => !p.cancelled);

      if (active.length === 0) {
        booking.status = "cancelled";
      }

      await booking.save({ session });
    }

    await session.commitTransaction();
    committed = true;

    // =========================================================
    // 💰 EXECUTE REFUNDS AFTER COMMIT
    // =========================================================
    for (const task of refundTasks) {
      const result = await refundPayment(task.transactionId, task.amount);

      if (result && result.success) {
        // ✅ refund requested (NOT completed)
        if (task.type === "full") {
          await Booking.findByIdAndUpdate(id, {
            paymentStatus: "refund_pending",
            refundRequestedAt: new Date(),
          });
        } else {
          await Booking.updateOne(
            { _id: id },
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
        // ❌ refund failed
        await Booking.findByIdAndUpdate(id, {
          paymentStatus: "refund_failed",
        });
      }
    }

    return sendRes(res, 200, true, "Cancellation processed");
  } catch (err) {
    if (!committed) await session.abortTransaction();

    console.error("cancelBooking:", err);
    return sendRes(res, 500, false, err.message);
  } finally {
    session.endSession();
  }
};
// done !
exports.getMyBooks = async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;

    const pageNum = Math.max(Number(page), 1);
    const limitNum = Math.min(Math.max(Number(limit), 1), 50);

    const userId = req.user.id;
    const userEmail = req.user.email?.toLowerCase().trim();

    // 🔥 FILTER (owner أو passenger)
    const filter = {
      $or: [
        { user: userId },
        ...(userEmail
          ? [
              {
                passengers: {
                  $elemMatch: { email: userEmail },
                },
              },
            ]
          : []),
      ],
      deleted: { $ne: true }, // ✅ مهم
    };

    // 🔎 FETCH
    const bookings = await Booking.find(filter)
      .populate({
        path: "trip",
        select: "departureDate arrivalDate",
        populate: [
          { path: "fromStation", select: "name" },
          { path: "toStation", select: "name" },
          { path: "train", select: "number type" },
        ],
      })
      .populate({
        path: "seats",
        select: "seatNumber class coach price status",
      })
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean();

    const total = await Booking.countDocuments(filter);

    // 🕒 format helper
    const formatTime = (d) =>
      d
        ? new Date(d).toLocaleTimeString("en-US", {
            hour: "2-digit",
            minute: "2-digit",
          })
        : null;

    const now = new Date();

    // 🎯 RESPONSE
    const formatted = bookings.map((b) => {
      const isOwner = b.user?.toString() === userId;

      let passengers = b.passengers || [];

      // 🔥 filter لو مش owner
      if (!isOwner && userEmail) {
        passengers = passengers.filter(
          (p) => p.email && p.email.toLowerCase() === userEmail,
        );
      }

      // 🔥 CHECK EXPIRE
      const isExpired =
        b.paymentStatus === "pending" &&
        b.expiresAt &&
        new Date(b.expiresAt) < now;

      return {
        bookingId: b._id,
        tripId: b.trip?._id,

        trainNumber: b.trip?.train?.number,
        trainType: b.trip?.train?.type,

        from: b.trip?.fromStation?.name,
        to: b.trip?.toStation?.name,

        departureTime: formatTime(b.trip?.departureDate),
        arrivalTime: formatTime(b.trip?.arrivalDate),

        seats: (b.seats || []).map((s) => ({
          id: s._id,
          number: s.seatNumber,
          class: s.class,
          coach: s.coach,
          price: s.price,
          status: s.status,
        })),

        passengers,

        totalSeats: b.seats?.length || 0,

        paymentStatus: isExpired ? "expired" : b.paymentStatus,

        expiresAt: b.expiresAt || null,

        bookedAt: b.createdAt,

        isOwner,
      };
    });

    return sendRes(res, 200, true, "Bookings fetched", {
      bookings: formatted,
      pagination: {
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    console.error("getMyBooks:", err);
    return sendRes(res, 500, false, "Server error");
  }
};
// done !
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
