const Station = require('../models/Station')
const Trip = require('../models/Trip')
const Seat = require('../models/Seat')
const Booking = require('../models/Booking')
const {
  sendBookedTicketEmail,
  sendHoldTicketEmail,
} = require('../services/emailService')
const QRCode = require('qrcode')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const axios = require('axios')
const User = require('../models/User') // ✅ adjust path if needed
const sendRes = (
  res,
  { success = true, msg = '', data = null, status = 200 }
) => {
  return res.status(status).json({
    success,
    msg,
    data,
  })
}
// البحث عن الرحلات من يوم حتى 30 يوم بعده
exports.searchTrips = async (req, res) => {
  try {
    const { from, to, date } = req.query

    if (!from || !to || !date) {
      return res
        .status(400)
        .json({ success: false, msg: 'from, to, and date are required' })
    }

    // بداية ونهاية اليوم
    const startDate = new Date(date)
    startDate.setHours(0, 0, 0, 0)

    const endDate = new Date(date)
    endDate.setHours(23, 59, 59, 999)

    const trip = await Trip.findOne({
      fromStation: from,
      toStation: to,
      departureDate: { $gte: startDate, $lte: endDate },
      deleted: false,
      status: 'scheduled',
    })
      .populate('train fromStation toStation routeStops.station')
      .sort({ departureDate: 1 })
      .lean()

    if (!trip) {
      return res.json({ success: false, msg: 'No trip found for this date' })
    }

    return res.json({
      success: true,
      msg: 'Trip fetched successfully',
      data: trip,
    })
  } catch (err) {
    return res.status(500).json({ success: false, msg: err.message })
  }
}
exports.getTripStops = async (req, res) => {
  try {
    const { tripId } = req.params
    const { departureDate } = req.query // التاريخ من query string

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return res.status(400).json({
        success: false,
        msg: 'Invalid trip ID',
        data: null,
      })
    }

    // بناء الشرط
    const query = { _id: tripId, deleted: false, archived: false }
    if (departureDate) query.departureDate = new Date(departureDate)

    // جلب الرحلة
    const trip = await Trip.findOne(query)
      .populate('fromStation', 'name displayName')
      .populate('toStation', 'name displayName')
      .populate('train', 'name number type averageSpeed deleted')
      .lean()

    if (!trip) {
      return res.status(404).json({
        success: false,
        msg: 'Trip not found',
        data: null,
      })
    }

    // استخدم stops لو موجودة، وإلا routeStops
    const stops = trip.stops?.length ? trip.stops : trip.routeStops || []

    return res.status(200).json({
      success: true,
      msg: 'Stops fetched successfully',
      data: {
        tripId: trip._id,
        departureDate: trip.departureDate,
        arrivalDate: trip.arrivalDate,
        stopsCount: stops.length,
        stops: stops.map((s) => ({
          stationId: s.station?._id || s.station,
          stationName: s.station?.displayName || s.station?.name || undefined,
          arrivalTime: s.arrivalTime,
          departureTime: s.departureTime,
        })),
      },
    })
  } catch (err) {
    return res.status(500).json({
      success: false,
      msg: err.message,
      data: null,
    })
  }
}

exports.getAllStations = async (req, res) => {
  try {
    // تقدر تضيف باراميترز للفرز أو الفلترة من الـ query
    const { status, country } = req.query

    const filter = {
      deleted: false,
    }

    if (status) {
      filter.status = status // "active" أو "inactive"
    }

    if (country) {
      filter.country = country
    }

    const stations = await Station.find(filter)
      .sort({ priority: -1, name: 1 }) // الأولوية ثم الاسم
      .lean()

    return res.json({
      success: true,
      msg: 'Stations fetched successfully',
      count: stations.length,
      data: stations,
    })
  } catch (err) {
    return res.status(500).json({
      success: false,
      msg: err.message,
    })
  }
}
exports.getSeatsByTrip = async (req, res) => {
  try {
    const { tripId, date } = req.query

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      return res.status(400).json({ success: false, msg: 'Invalid trip ID' })
    }

    if (!date) {
      return res.status(400).json({ success: false, msg: 'Date is required' })
    }

    const startDate = new Date(date)
    const endDate = new Date(startDate)
    endDate.setDate(startDate.getDate() + 1) // نفس اليوم فقط

    const trip = await Trip.findOne({
      _id: tripId,
      departureDate: { $gte: startDate, $lt: endDate },
      deleted: false,
    }).populate('train fromStation toStation')

    if (!trip) {
      return res
        .status(404)
        .json({ success: false, msg: 'Trip not found for this date' })
    }

    const seats = await Seat.find({ trip: trip._id, deleted: false }).lean()

    const stats = {
      total: seats.length,
      available: seats.filter((s) => s.status === 'available').length,
      reserved: seats.filter((s) => s.status === 'reserved').length,
      booked: seats.filter((s) => s.status === 'booked').length,
    }

    return res.json({
      success: true,
      msg: 'Seats fetched',
      data: {
        tripId: trip._id,
        trainId: trip.train._id,
        stats,
        seats,
      },
    })
  } catch (err) {
    return res.status(500).json({ success: false, msg: err.message })
  }
}
// ✅ HOLD/BOOK مع أو بدون إيميل أو دفع
exports.bookOrHoldSeatWithPayment = async (req, res) => {
  const session = await mongoose.startSession()
  let committed = false

  try {
    session.startTransaction()

    const { tripId, action, userEmail, transactionId, paid, passengers } =
      req.body

    if (!mongoose.Types.ObjectId.isValid(tripId)) {
      throw new Error('Invalid trip ID')
    }

    const trip = await Trip.findById(tripId)
      .populate('train fromStation toStation stops.station') // ✅ استخدم stops
      .session(session)

    if (!trip || trip.deleted) throw new Error('Trip not found')
    if (new Date(trip.departureDate) <= new Date())
      throw new Error('Trip already departed')

    const user = userEmail
      ? await User.findOne({ email: userEmail }).session(session)
      : null

    let updatedSeats = []
    let passengerDocs = []
    let seatNumbers = []

    for (const p of passengers) {
      if (!mongoose.Types.ObjectId.isValid(p.seatId)) {
        throw new Error('Invalid seat ID')
      }

      const seat = await Seat.findOne({ _id: p.seatId, trip: tripId }).session(
        session
      )
      if (!seat) throw new Error(`Seat ${p.seatId} not found`)
      if (seat.status === 'booked')
        throw new Error(`Seat ${seat.seatNumber} already booked`)
      if (seat.status === 'reserved' && action === 'hold')
        throw new Error(`Seat ${seat.seatNumber} already reserved`)

      seat.status = action === 'book' ? 'booked' : 'reserved'
      seat.reservedBy = user ? user._id : null
      seat.reservedAt = new Date()
      await seat.save({ session })

      updatedSeats.push(seat._id)
      seatNumbers.push(
        `Seat ${seat.seatNumber} (${seat.classType}, ${seat.seatType})`
      )

      passengerDocs.push({
        name: p.fullName || 'Passenger',
        phone: p.phone,
        nationalId: p.nationalId,
        profileType: p.profileType,
        nationality: p.nationality,
        gender: p.gender,
        bookingSegmentIndex: 0,
        ticketPrice: seat.price,
        ticketCode: 'TICKET_' + Date.now() + '_' + seat.seatNumber,
        email: userEmail,
      })
    }

    let paymentStatus = paid ? 'paid' : 'pending'
    const bookingCode =
      'BOOK_' + Date.now() + '_' + Math.floor(Math.random() * 10000)

    const qrData = `BOOKING:${bookingCode}|SEATS:${updatedSeats.join(',')}|USER:${userEmail}`
    const qrCodeImage = await QRCode.toDataURL(qrData)

    const booking = await Booking.create(
      [
        {
          user: user ? user._id : null,
          trip: tripId,
          seats: updatedSeats,
          bookingCode,
          paymentStatus,
          transactionId: transactionId || null,
          paidAt: paid ? new Date() : null,
          qrCode: qrCodeImage,
          passengers: passengerDocs,
        },
      ],
      { session }
    )

    await session.commitTransaction()
    committed = true

    const tripInfo = {
      trainName: trip.train.name,
      trainType: trip.train.type,
      coaches: trip.train.coaches,
      createdAt: trip.train.createdAt,
      features: trip.train.features,
      fromStation: {
        name: trip.fromStation.name,
        coordinates: trip.fromStation.coordinates,
      },
      toStation: {
        name: trip.toStation.name,
        coordinates: trip.toStation.coordinates,
      },
      departure: trip.departureDate,
      arrival: trip.arrivalDate,
      route: trip.train.route,
      stops: trip.stops.map((s) => ({
        station: s.station.name,
        coordinates: s.station.coordinates,
        arrivalTime: s.arrivalTime,
        departureTime: s.departureTime,
      })),
    }

    if (userEmail) {
      const emailData = {
        userName: userEmail,
        seatNumbers,
        passengers: passengerDocs,
        totalPrice: passengerDocs.reduce((sum, p) => sum + p.ticketPrice, 0),
        qrCode: booking[0].qrCode,
        tripInfo,
      }
      if (action === 'book') {
        await sendBookedTicketEmail(userEmail, emailData)
      } else {
        await sendHoldTicketEmail(userEmail, emailData)
      }
    }

    return res.json({
      success: true,
      msg: `Seats ${action}ed successfully`,
      data: { seats: updatedSeats, booking: booking[0], paidStatus: paid },
    })
  } catch (err) {
    if (!committed) await session.abortTransaction()
    return res.status(500).json({ success: false, msg: err.message })
  } finally {
    session.endSession()
  }
}

exports.cancelBooking = async (req, res) => {
  const session = await mongoose.startSession()
  let committed = false

  try {
    session.startTransaction()

    const { id } = req.params
    const now = new Date()
    const authUserId = req.user?.id || null
    const authUserEmail = req.user?.email?.toLowerCase().trim() || null
    const { bookingCode, email, phone } = req.body

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new Error('Invalid booking id')
    }

    // =========================================
    // GET BOOKING
    // =========================================
    const booking = await Booking.findOne({ _id: id, deleted: false })
      .populate({
        path: 'trip',
        populate: [
          { path: 'fromStation', select: 'name' },
          { path: 'toStation', select: 'name' },
          { path: 'train', select: 'number type' },
        ],
      })
      .session(session)

    if (!booking) throw new Error('Booking not found')

    // =========================================
    // VALIDATE BOOKING CODE
    // =========================================
    if (bookingCode && booking.bookingCode !== bookingCode) {
      throw new Error('Invalid booking code')
    }

    // =========================================
    // PREVENT DUPLICATES
    // =========================================
    if (['cancelled', 'cancelling'].includes(booking.status)) {
      throw new Error('Booking already cancelling/cancelled')
    }
    if (['refunded', 'refund_pending'].includes(booking.paymentStatus)) {
      throw new Error('Refund already processed')
    }

    // =========================================
    // PREVENT AFTER DEPARTURE
    // =========================================
    if (new Date(booking.trip.departureDate) <= now) {
      throw new Error('Cannot cancel after departure')
    }

    // =========================================
    // LOCK BOOKING
    // =========================================
    booking.status = 'cancelling'
    await booking.save({ session })

    // =========================================
    // REFUND RULE
    // =========================================
    const refundDeadline = new Date(booking.trip.departureDate)
    refundDeadline.setHours(refundDeadline.getHours() - 24)
    const allowRefund = now < refundDeadline
    const refundTasks = []

    // =========================================
    // CHECK OWNER
    // =========================================
    const isOwner = authUserId && booking.user?.toString() === authUserId

    // =========================================
    // OWNER FULL CANCELLATION
    // =========================================
    if (isOwner) {
      await Seat.updateMany(
        {
          _id: { $in: booking.seats },
          trip: booking.trip._id,
          status: 'booked',
          deleted: false,
        },
        {
          $set: {
            status: 'available',
            lockedBy: null,
            lockedUntil: null,
            bookedAt: null,
          },
        },
        { session }
      )

      booking.passengers.forEach((p) => {
        if (!p.cancelled) {
          p.cancelled = true
          p.cancelledAt = now
          p.cancelledBy = authUserId
        }
      })

      booking.status = 'cancelled'
      booking.cancelledAt = now

      if (booking.paymentStatus === 'paid' && allowRefund) {
        const amount =
          booking.passengers.reduce((sum, p) => sum + (p.ticketPrice || 0), 0) *
          100
        refundTasks.push({
          type: 'full',
          transactionId: booking.transactionId,
          amount,
        })
      }

      await booking.save({ session })
    }

    // =========================================
    // GUEST / PASSENGER PARTIAL CANCEL
    // =========================================
    else {
      let passengerIndex = -1
      if (authUserEmail) {
        passengerIndex = booking.passengers.findIndex(
          (p) => p.email?.toLowerCase().trim() === authUserEmail
        )
      }
      if (passengerIndex === -1 && (email || phone)) {
        passengerIndex = booking.passengers.findIndex((p) => {
          const sameEmail =
            email &&
            p.email?.toLowerCase().trim() === email?.toLowerCase().trim()
          const samePhone = phone && p.phone === phone
          return sameEmail || samePhone
        })
      }
      if (passengerIndex === -1) throw new Error('Not authorized')

      const passenger = booking.passengers[passengerIndex]
      if (passenger.cancelled) throw new Error('Passenger already cancelled')
      if (passenger.refunded || passenger.refundPending)
        throw new Error('Refund already processed')

      // release seat
      if (passenger.seatId) {
        await Seat.updateOne(
          {
            _id: passenger.seatId,
            trip: booking.trip._id,
            status: 'booked',
            deleted: false,
          },
          {
            $set: {
              status: 'available',
              lockedBy: null,
              lockedUntil: null,
              bookedAt: null,
            },
          },
          { session }
        )
      }

      passenger.cancelled = true
      passenger.cancelledAt = now
      passenger.cancelledBy = authUserId || null

      if (booking.paymentStatus === 'paid' && allowRefund) {
        refundTasks.push({
          type: 'partial',
          passengerIndex,
          transactionId: booking.transactionId,
          amount: (passenger.ticketPrice || 0) * 100,
        })
      }

      const activePassengers = booking.passengers.filter((p) => !p.cancelled)
      if (activePassengers.length === 0) {
        booking.status = 'cancelled'
        booking.cancelledAt = now
      }

      await booking.save({ session })
    }

    // =========================================
    // COMMIT
    // =========================================
    await session.commitTransaction()
    committed = true

    // =========================================
    // EXECUTE REFUNDS
    // =========================================
    for (const task of refundTasks) {
      const result = await refundPayment(task.transactionId, task.amount)
      if (result.success) {
        if (task.type === 'full') {
          await Booking.findByIdAndUpdate(id, {
            paymentStatus: 'refund_pending',
            refundRequestedAt: new Date(),
          })
        } else {
          await Booking.updateOne(
            { _id: id },
            {
              $set: {
                [`passengers.${task.passengerIndex}.refundPending`]: true,
                [`passengers.${task.passengerIndex}.refundRequestedAt`]:
                  new Date(),
                paymentStatus: 'partially_refund_pending',
              },
            }
          )
        }
      } else {
        await Booking.findByIdAndUpdate(id, { paymentStatus: 'refund_failed' })
      }
    }

    // =========================================
    // RESPONSE
    // =========================================
    return res.json({
      success: true,
      msg: allowRefund
        ? 'Your cancellation request has been sent successfully to the payment provider. Waiting for refund to be processed.'
        : 'Your booking has been cancelled successfully (no refund available).',
      data: {
        bookingId: booking._id,
        bookingCode: booking.bookingCode,
        paidStatus: booking.paymentStatus === 'paid',
        refundStatus: booking.paymentStatus.includes('refund')
          ? booking.paymentStatus
          : 'none',
      },
    })
  } catch (err) {
    if (!committed) await session.abortTransaction()
    console.error('cancelBooking:', err)
    return res.status(500).json({ success: false, msg: err.message })
  } finally {
    session.endSession()
  }
}
exports.getMyBookById = async (req, res) => {
  try {
    const { id } = req.params
    const { email, phone } = req.body

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendRes(res, {
        success: false,
        msg: 'Invalid booking id',
        status: 400,
      })
    }

    const authUserId = req.user?.id || null
    const authUserEmail = req.user?.email?.toLowerCase().trim() || null

    const booking = await Booking.findOne({ _id: id, deleted: false })
      .populate({
        path: 'trip',
        populate: [
          { path: 'fromStation', select: 'name' },
          { path: 'toStation', select: 'name' },
          { path: 'train', select: 'number type' },
        ],
      })
      .populate({
        path: 'seats',
        select: 'seatNumber classType coach price status',
      })
      .lean()

    if (!booking) {
      return sendRes(res, {
        success: false,
        msg: 'Booking not found',
        status: 404,
      })
    }

    const isOwner = authUserId && booking.user?.toString() === authUserId
    let passengers = booking.passengers || []

    // =========================================
    // ACCESS CONTROL (مرن: يسمح بدون إيميل)
    // =========================================
    if (!isOwner) {
      passengers = passengers.filter((p) => {
        const sameEmail =
          email && p.email?.toLowerCase().trim() === email?.toLowerCase().trim()
        const samePhone = phone && p.phone === phone
        const sameAuthEmail =
          authUserEmail && p.email?.toLowerCase().trim() === authUserEmail
        return sameEmail || samePhone || sameAuthEmail
      })

      // ✅ حتى لو مفيش إيميل أو هاتف، نسمح بعرض التذكرة داخل التطبيق
      if (passengers.length === 0 && !email && !phone && !authUserEmail) {
        passengers = booking.passengers // عرض كل الركاب كـ history
      }

      if (passengers.length === 0) {
        return sendRes(res, {
          success: false,
          msg: 'Not authorized to view this booking',
          status: 403,
        })
      }
    }

    // =========================================
    // RESPONSE مع عرض التذكرة
    // =========================================
    return sendRes(res, {
      success: true,
      msg: 'Booking fetched successfully',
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
          // ✅ إضافة ticketCode لكل راكب
          tickets: passengers.map((p) => ({
            passengerName: p.name,
            seatId: p.seatId,
            ticketCode: p.ticketCode,
            cancelled: p.cancelled || false,
          })),
        },
      },
    })
  } catch (err) {
    return sendRes(res, {
      success: false,
      msg: err.message,
      status: 500,
    })
  }
}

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
