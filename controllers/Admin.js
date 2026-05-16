const mongoose = require("mongoose");
const Trip = require("../models/Trip");
const Station = require("../models/Station");
const Seat = require("../models/Seat");
const bcrypt = require("bcryptjs");
const Train = require("../models/Train");
const User = require("../models/User");
const Booking = require("../models/Booking");
const { sendEmail } = require("../services/emailService");
const { sendSMS } = require("../services/smsService");

const {
  generateOTP,
  hashOTP,
  extractDOBFromNationalId,
} = require("../utils/authHelpers");

// 🔧 helper
const send = (
  res,
  { success = true, msg = "", data = null, count, status = 200 } = {},
) => {
  const safeStatus = Number.isInteger(status) ? status : 200;

  return res.status(safeStatus).json({
    success,
    msg,
    ...(count !== undefined && { count }),
    data,
  });
};

const generateTalgoSeats = (train, tripId, basePrice = 0) => {
  let seatNumber = 1;
  const seats = [];

  // زيادات السعر حسب نوع القطار أو الكلاس
  const priceMap = {
    VIP: basePrice + 200,
    Spanish: basePrice + 150,
    French: basePrice + 100,
    Russian: basePrice + 50,
    Talgo: basePrice,
    First: basePrice + 100,
    Second: basePrice,
  };

  // دالة مساعدة لإضافة كرسي
  const pushSeat = (classType, row, position) => {
    seats.push({
<<<<<<< HEAD
      train: train._id, // ✅ ObjectId القطار
      trip: tripId, // ✅ ObjectId الرحلة
      seatNumber: seatNumber++,
=======
      trip: tripId,
      seatNumber: seatNumber++, // ✅ بدل number
>>>>>>> 0d4650666c390957420359fbdb8952095dc3ba10
      classType,
      status: "available",
      price: priceMap[classType] || basePrice,
      row,
      position,
<<<<<<< HEAD
      trainType: train.type, // نوع القطار (للمرجعية فقط)
=======
      trainType: train.type,
>>>>>>> 0d4650666c390957420359fbdb8952095dc3ba10
    });
  };

  // ✅ توليد المقاعد الأساسية حسب العدد الكلي للقطار
  if (train.seats && train.seats > 0) {
    for (let i = 1; i <= train.seats; i++) {
      pushSeat(train.type, Math.ceil(i / 4), i % 4 === 0 ? "aisle" : "window");
    }
  }

  // =====================
  // SECOND CLASS (Talgo 2-2 zigzag)
  // =====================
  if (train.classes?.Second) {
    const total = train.classes.Second;
    let created = 0;
    let row = 1;

    while (created < total) {
      const isReversed = row % 2 === 0;
      const layout = isReversed
        ? ["window", "aisle", "aisle", "window"].reverse()
        : ["window", "aisle", "aisle", "window"];

      for (let pos of layout) {
        if (created >= total) break;
        pushSeat("Second", row, pos);
        created++;
      }
      row++;
    }
  }

  // =====================
  // FIRST CLASS (Talgo 2+1)
  // =====================
  if (train.classes?.First) {
    const total = train.classes.First;
    let created = 0;
    let row = 1;

    while (created < total) {
      const layout = ["window", "aisle", "window"];
      for (let pos of layout) {
        if (created >= total) break;
        pushSeat("First", row, pos);
        created++;
      }
      row++;
    }
  }

  // =====================
  // VIP (simple 1-1)
  // =====================
  if (train.classes?.VIP) {
    const total = train.classes.VIP;
    for (let i = 0; i < total; i++) {
      pushSeat("VIP", Math.floor(i / 2) + 1, i % 2 === 0 ? "window" : "aisle");
    }
  }

  return seats;
};

// ===== Create =====
exports.createStations = async (req, res) => {
  try {
    const { stations } = req.body;

    if (!Array.isArray(stations) || stations.length === 0) {
      return send(res, {
        success: false,
        msg: "Stations array required",
        status: 400,
      });
    }

    const ops = [];

    for (const s of stations) {
      if (!s.name?.trim()) continue;

      const normalizedName = s.name.trim().toLowerCase();

      const validCoords =
        Array.isArray(s.coordinates) &&
        s.coordinates.length === 2 &&
        typeof s.coordinates[0] === "number" &&
        typeof s.coordinates[1] === "number";

      ops.push({
        updateOne: {
          filter: {
            normalizedName,
            $or: [{ deleted: false }, { deleted: { $exists: false } }],
          },
          update: {
            $set: {
              name: s.name.trim(),
              normalizedName,
              location: s.location?.trim() || "",
              coordinates: validCoords
                ? { type: "Point", coordinates: s.coordinates }
                : undefined,
              status: s.status || "active",
            },
          },
          upsert: true,
        },
      });
    }

    if (!ops.length) {
      return send(res, {
        success: false,
        msg: "No valid stations",
        status: 400,
      });
    }

    const result = await Station.bulkWrite(ops);

    const names = stations.map((s) => s.name.trim());
    const updatedStations = await Station.find({
      name: { $in: names },
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    });

    return send(res, {
      success: true,
      msg: "Stations upserted",
      count: result.upsertedCount + result.modifiedCount,
      data: updatedStations,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.createStation = async (req, res) => {
  try {
    const { name, location, coordinates, status } = req.body;

    if (!name?.trim()) {
      return send(res, {
        success: false,
        msg: "Station name required",
        status: 400,
      });
    }

    const normalizedName = name.trim().toLowerCase();

    const validCoords =
      Array.isArray(coordinates) &&
      coordinates.length === 2 &&
      typeof coordinates[0] === "number" &&
      typeof coordinates[1] === "number";

    const station = await Station.findOneAndUpdate(
      {
        normalizedName,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      },
      {
        $setOnInsert: {
          name: name.trim(),
          normalizedName,
          location: location?.trim() || "",
          coordinates: validCoords ? { type: "Point", coordinates } : undefined,
          status: status || "active",
        },
      },
      {
        new: true,
        upsert: true,
      },
    );

    return send(res, {
      success: true,
      msg: "Station created",
      data: station,
      status: 201,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.createTrains = async (req, res) => {
  try {
    const { trains } = req.body;

    if (!Array.isArray(trains) || !trains.length) {
      return send(res, {
        success: false,
        msg: "Invalid trains array",
        status: 400,
      });
    }

    const ops = [];

    for (const t of trains) {
      if (!t.number || !t.name || !t.type) continue;

      ops.push({
        updateOne: {
          filter: {
            number: t.number,
            $or: [{ deleted: false }, { deleted: { $exists: false } }],
          },
          update: {
            $set: {
              name: t.name.trim(),
              type: t.type,
              status: t.status || "active",
              classes: {
                VIP: t.classes?.VIP || 0,
                First: t.classes?.First || 0,
                Second: t.classes?.Second || 0,
              },
              layout: t.layout || "standard",
            },
          },
          upsert: true,
        },
      });
    }

    const result = await Train.bulkWrite(ops);

    return send(res, {
      success: true,
      msg: "Trains upserted",
      count: result.upsertedCount + result.modifiedCount,
      data: trains,
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.createTrain = async (req, res) => {
  try {
    const { number, name, type, classes, layout, status } = req.body;

    if (!number || !name || !type) {
      return send(res, { success: false, msg: "Invalid input", status: 400 });
    }

    const train = await Train.findOneAndUpdate(
      {
        number,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      },
      {
        $setOnInsert: {
          name: name.trim(),
          type,
          status: status || "active",
          classes: {
            VIP: classes?.VIP || 0,
            First: classes?.First || 0,
            Second: classes?.Second || 0,
          },
          layout: layout || "standard",
        },
      },
      {
        new: true,
        upsert: true,
      },
    );

    return send(res, {
      success: true,
      msg: "Train created",
      data: train,
      status: 201,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.createTrips = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    if (!Array.isArray(req.body.trips) || req.body.trips.length === 0) {
      throw new Error("Invalid trips array");
    }

    const createdTrips = [];

    for (const item of req.body.trips) {
      const {
        train,
        fromStation,
        toStation,
        departureDate,
        arrivalDate,
        price,
        stops,
      } = item;

      if (
        !train ||
        !fromStation ||
        !toStation ||
        !departureDate ||
        !arrivalDate ||
        !price ||
        price <= 0
      ) {
        throw new Error("Missing required fields or invalid price");
      }

      const foundTrain = await Train.findOne({
        _id: train,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      }).session(session);
      if (!foundTrain) throw new Error("Train not found");

      const exists = await Trip.findOne({
        train,
        fromStation,
        toStation,
        departureDate: new Date(departureDate),
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      }).session(session);

      if (exists) throw new Error("Trip already exists");

      const durationMinutes = Math.floor(
        (new Date(arrivalDate) - new Date(departureDate)) / 60000,
      );
      const duration = `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`;

      // ✅ تجهيز الـ stops مع التفاصيل
      const formattedStops = (stops || []).map((s) => ({
        station: s.station,
        arrivalTime: s.arrivalTime,
        departureTime: s.departureTime,
      }));

      const trip = await Trip.create(
        [
          {
            train,
            fromStation,
            toStation,
            departureDate,
            arrivalDate,
            price,
            duration,
            stops: formattedStops,
          },
        ],
        { session },
      );

      const seats = generateTalgoSeats(foundTrain, trip[0]._id, price);
      await Seat.insertMany(seats, { session });

      createdTrips.push({
        trip: trip[0],
        seatsCreated: seats.length,
        trainType: foundTrain.type,
        seatPriceRange: {
          min: Math.min(...seats.map((s) => s.price)),
          max: Math.max(...seats.map((s) => s.price)),
        },
      });
    }

    await session.commitTransaction();
    session.endSession();

    return send(res, {
      success: true,
      msg: "Trips created with seats and routes",
      count: createdTrips.length,
      data: createdTrips,
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();

    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.createTrip = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const {
      train,
      fromStation,
      toStation,
      departureDate,
      arrivalDate,
      price,
      stops,
    } = req.body;

    if (
      !train ||
      !fromStation ||
      !toStation ||
      !departureDate ||
      !arrivalDate ||
      !price ||
      price <= 0
    ) {
      throw new Error("Missing required fields or invalid price");
    }

    if (
      !mongoose.Types.ObjectId.isValid(train) ||
      !mongoose.Types.ObjectId.isValid(fromStation) ||
      !mongoose.Types.ObjectId.isValid(toStation)
    ) {
      throw new Error("Invalid IDs");
    }

    if (fromStation === toStation) {
      throw new Error("From and To station cannot be same");
    }

    if (new Date(arrivalDate) <= new Date(departureDate)) {
      throw new Error("Arrival must be after departure");
    }

    const foundTrain = await Train.findOne({
      _id: train,
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    }).session(session);
    if (!foundTrain) throw new Error("Train not found");

    const exists = await Trip.findOne({
      train,
      fromStation,
      toStation,
      departureDate: new Date(departureDate),
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    }).session(session);

    if (exists) throw new Error("Trip already exists");

    const durationMinutes = Math.floor(
      (new Date(arrivalDate) - new Date(departureDate)) / 60000,
    );
    const duration = `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`;

    // ✅ تجهيز الـ stops مع التفاصيل
    const formattedStops = (stops || []).map((s) => ({
      station: s.station,
      arrivalTime: s.arrivalTime,
      departureTime: s.departureTime,
    }));

    const trip = await Trip.create(
      [
        {
          train,
          fromStation,
          toStation,
          departureDate,
          arrivalDate,
          price,
          duration,
          stops: formattedStops,
        },
      ],
      { session },
    );

    const seats = generateTalgoSeats(foundTrain, trip[0]._id, price);
    await Seat.insertMany(seats, { session });

    await session.commitTransaction();
    session.endSession();

    return send(res, {
      success: true,
      msg: "Trip created with seats and route",
      data: trip[0],
      seatsCreated: seats.length,
      trainType: foundTrain.type,
      seatPriceRange: {
        min: Math.min(...seats.map((s) => s.price)),
        max: Math.max(...seats.map((s) => s.price)),
      },
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();

    return send(res, {
      success: false,
      msg: err.message,
      status: 400,
    });
  }
};

//// we sdid stop here in check new fueautres
exports.adminManageSeats = async (req, res) => {
  try {
    const { seats } = req.body;

    if (!Array.isArray(seats) || seats.length === 0) {
      return sendRes(res, 400, false, "Seats array required");
    }

    const operations = [];

    for (const s of seats) {
      const { seatId, updates } = s;

      if (!seatId || !mongoose.Types.ObjectId.isValid(seatId)) {
        throw new Error("Invalid seatId");
      }

      const existingSeat = await Seat.findOne({
        _id: seatId,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      });
      if (!existingSeat) throw new Error("Seat not found");

      // 🔒 Protect critical fields
      const forbiddenFields = ["seatNumber", "trip", "classType", "row"];
      for (const key of Object.keys(updates)) {
        if (forbiddenFields.includes(key)) {
          throw new Error(`Cannot update protected field: ${key}`);
        }
      }

      // ✅ Safe soft delete
      if (updates.deleted === true) {
        operations.push({
          updateOne: {
            filter: { _id: seatId },
            update: { $set: { deleted: true } },
          },
        });
      } else {
        operations.push({
          updateOne: {
            filter: { _id: seatId },
            update: { $set: updates },
          },
        });
      }
    }

    const result = await Seat.bulkWrite(operations);

    return sendRes(res, 200, true, "Seats updated", {
      modified: result.modifiedCount,
    });
  } catch (err) {
    console.error("adminManageSeats:", err);
    return sendRes(res, 500, false, err.message);
  }
};

//==========  Get  =========
exports.getTripById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, {
        success: false,
        msg: "Invalid ID",
        status: 400,
      });
    }

    const trip = await Trip.findOne({
      _id: id,
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    })
      .populate("train fromStation toStation")
      .populate("stops.station", "name")
      .lean();

    if (!trip) {
      return send(res, {
        success: false,
        msg: "Trip not found",
        status: 404,
      });
    }

    const durationMs =
      new Date(trip.arrivalDate) - new Date(trip.departureDate);

    const hours = Math.floor(durationMs / (1000 * 60 * 60));
    const minutes = Math.floor((durationMs % (1000 * 60 * 60)) / (1000 * 60));

    return send(res, {
      success: true,
      msg: "Trip fetched",
      data: {
        ...trip,
        duration: `${hours}h ${minutes}m`,
      },
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.getTripRoute = async (req, res) => {
  try {
    const { tripId } = req.params;

    if (!tripId || !mongoose.Types.ObjectId.isValid(tripId)) {
      return send(res, {
        success: false,
        msg: "Valid tripId required",
        status: 400,
      });
    }

    const trip = await Trip.findOne({
      _id: tripId,
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    })
      .populate("fromStation toStation")
      .populate("stops.station", "name")
      .lean();

    if (!trip) {
      return send(res, {
        success: false,
        msg: "Trip not found",
        status: 404,
      });
    }

    const route = [
      { name: trip.fromStation.name },
      ...(trip.stops || []).map((s) => ({
        name: s.station?.name,
        arrivalTime: s.arrivalTime,
        departureTime: s.departureTime,
      })),
      { name: trip.toStation.name },
    ];

    return send(res, {
      success: true,
      msg: "Trip route fetched",
      count: route.length,
      data: {
        tripId: trip._id,
        route,
      },
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.getAllTrips = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 10, 100);

    const query = {
      status: "scheduled",
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    };

    const trips = await Trip.find(query)
      .populate("train fromStation toStation")
      .sort({ departureDate: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    const count = await Trip.countDocuments(query);

    return send(res, {
      success: true,
      msg: "Trips fetched",
      count,
      page,
      pages: Math.ceil(count / limit),
      data: trips,
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.getTrainById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, {
        success: false,
        msg: "Invalid ID",
        status: 400,
      });
    }

    const train = await Train.findOne({
      _id: id,
      $or: [
        { deleted: false }, // ✅ السجلات الجديدة
        { deleted: { $exists: false } }, // ✅ السجلات القديمة
      ],
    }).lean();

    if (!train) {
      return send(res, {
        success: false,
        msg: "Train not found",
        status: 404,
      });
    }

    return send(res, { success: true, msg: "Train fetched", data: train });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};
exports.getAllTrains = async (req, res) => {
  try {
    const filter = {
      $or: [
        { deleted: false }, // ✅ السجلات الجديدة
        { deleted: { $exists: false } }, // ✅ السجلات القديمة
      ],
    };

    const trains = await Train.find(filter).lean();
    const count = await Train.countDocuments(filter);

    return send(res, {
      success: true,
      msg: "Trains fetched",
      count,
      data: trains,
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.getAllStations = async (req, res) => {
  try {
    const filter = {
      status: "active",
      $or: [
        { deleted: false }, // ✅ السجلات الجديدة
        { deleted: { $exists: false } }, // ✅ السجلات القديمة
      ],
    };

    const stations = await Station.find(filter).sort({ name: 1 }).lean();

    const count = await Station.countDocuments(filter);

    return send(res, {
      success: true,
      msg: "Stations fetched",
      count,
      data: stations,
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.getStationById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, {
        success: false,
        msg: "Invalid ID",
        status: 400,
      });
    }

    const station = await Station.findOne({
      _id: id,
      $or: [
        { deleted: false }, // ✅ السجلات الجديدة
        { deleted: { $exists: false } }, // ✅ السجلات القديمة
      ],
    }).lean();

    if (!station) {
      return send(res, {
        success: false,
        msg: "Station not found",
        status: 404,
      });
    }

    return send(res, { success: true, msg: "Station fetched", data: station });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};
exports.getSeatsByTrainId = async (req, res) => {
  try {
    const { trainId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(trainId)) {
      return send(res, {
        success: false,
        msg: "Invalid trainId",
        status: 400,
      });
    }

    const seats = await Seat.find({
      train: trainId,
      $or: [
        { deleted: false }, // ✅ السجلات الجديدة
        { deleted: { $exists: false } }, // ✅ السجلات القديمة
      ],
    })
      .populate("trip", "fromStation toStation departureDate")
      .populate("reservedBy", "-password")
      .sort({ seatNumber: 1 })
      .lean();

    return send(res, {
      success: true,
      msg: "Seats fetched",
      count: seats.length,
      data: seats,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.getSeatsByTripId = async (req, res) => {
  try {
    const { tripId } = req.params;

    if (!tripId || !mongoose.Types.ObjectId.isValid(tripId)) {
      return send(res, {
        success: false,
        msg: "Valid tripId required",
        status: 400,
      });
    }

    const seats = await Seat.find({
      trip: tripId,
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    })
      .populate("train", "number type")
      .populate("reservedBy", "-password")
      .sort({ seatNumber: 1 })
      .lean();

    return send(res, {
      success: true,
      msg: "Seats fetched",
      count: seats.length,
      data: seats,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.getAllUsers = async (req, res) => {
  try {
    const page = Math.max(+req.query.page || 1, 1);
    const limit = Math.min(+req.query.limit || 10, 100);

    const users = await User.find({
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    })
      .select("-password -signupOtp -tempOtp")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    const count = await User.countDocuments({
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    });

    return send(res, {
      success: true,
      msg: "Users fetched",
      count,
      page,
      pages: Math.ceil(count / limit),
      data: users,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

// ===== Update =====
exports.updateTripById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    delete req.body._id;
    delete req.body.createdAt;
    delete req.body.updatedAt;

    if (
      req.body.fromStation &&
      req.body.toStation &&
      req.body.fromStation === req.body.toStation
    ) {
      return send(res, {
        success: false,
        msg: "From and To station cannot be same",
        status: 400,
      });
    }

    if (
      req.body.departureDate &&
      req.body.arrivalDate &&
      new Date(req.body.arrivalDate) <= new Date(req.body.departureDate)
    ) {
      return send(res, {
        success: false,
        msg: "Arrival must be after departure",
        status: 400,
      });
    }

    const trip = await Trip.findOneAndUpdate(
      {
        _id: id,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      },
      req.body,
      { new: true, runValidators: true },
    )
      .populate("train fromStation toStation")
      .populate("stops.station", "name");

    if (!trip) {
      return send(res, { success: false, msg: "Trip not found", status: 404 });
    }

    return send(res, { success: true, msg: "Trip updated", data: trip });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.updateTrainById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    delete req.body._id;
    delete req.body.createdAt;
    delete req.body.updatedAt;

    const train = await Train.findOneAndUpdate(
      {
        _id: id,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      },
      req.body,
      { new: true, runValidators: true },
    );

    if (!train) {
      return send(res, { success: false, msg: "Train not found", status: 404 });
    }

    return send(res, { success: true, msg: "Train updated", data: train });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.updateStationById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    delete req.body._id;
    delete req.body.createdAt;
    delete req.body.updatedAt;

    if (req.body.name) {
      req.body.name = req.body.name.trim();
    }

    const station = await Station.findOneAndUpdate(
      {
        _id: id,
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      },
      req.body,
      { new: true, runValidators: true },
    );

    if (!station) {
      return send(res, {
        success: false,
        msg: "Station not found",
        status: 404,
      });
    }

    return send(res, { success: true, msg: "Station updated", data: station });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.updateSeatById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    delete req.body._id;
    delete req.body.createdAt;
    delete req.body.updatedAt;
    delete req.body.trip;
    delete req.body.train;

    const existingSeat = await Seat.findOne({
      _id: id,
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
    });

    if (!existingSeat) {
      return send(res, { success: false, msg: "Seat not found", status: 404 });
    }

    if (existingSeat.status === "booked") {
      return send(res, {
        success: false,
        msg: "Cannot update booked seat",
        status: 400,
      });
    }

    const seat = await Seat.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .populate("train", "number type")
      .populate("trip", "fromStation toStation departureDate")
      .populate("reservedBy", "-password");

    return send(res, { success: true, msg: "Seat updated", data: seat });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

//==== Delete =========
exports.deleteAllTrains = async (req, res) => {
  try {
    if (process.env.NODE_ENV === "production") {
      return send(res, {
        success: false,
        msg: "Not allowed in production",
        status: 403,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    await Promise.all([
      Train.updateMany({}, { $set: { deleted: true } }),
      Trip.updateMany({}, { $set: { deleted: true } }),
      Seat.updateMany({}, { $set: { deleted: true } }),
      Booking.updateMany({}, { $set: { deleted: true } }), // 🔥 بدل deleteMany
    ]);

    return send(res, {
      success: true,
      msg: "All trains, trips, seats and bookings soft-deleted successfully",
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};
exports.deleteTrainById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, {
        success: false,
        msg: "Invalid ID",
        status: 400,
      });
    }

    const train = await Train.findById(id);

    if (!train) {
      return send(res, {
        success: false,
        msg: "Train not found",
        status: 404,
      });
    }

    // 🚫 منع الحذف لو القطار مستخدم في رحلات
    const hasTrips = await Trip.exists({ train: id });
    if (hasTrips) {
      return send(res, {
        success: false,
        msg: "Cannot delete train used in trips",
        status: 400,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    train.deleted = true;
    await train.save();

    return send(res, {
      success: true,
      msg: "Train soft-deleted successfully",
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

exports.deleteTrip = async (req, res) => {
  let session = null;

  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new Error("Invalid ID");
    }

    if (process.env.USE_TRANSACTION === "true") {
      session = await mongoose.startSession();
      session.startTransaction();
    }

    const trip = session
      ? await Trip.findById(id).session(session)
      : await Trip.findById(id);

    if (!trip) throw new Error("Trip not found");

    // 🚫 منع الحذف لو فيه حجوزات مرتبطة
    const hasBookings = await Booking.exists({ trip: trip._id });
    if (hasBookings) throw new Error("Cannot delete trip with bookings");

    // ✅ soft delete بدل الحذف النهائي
    if (session) {
      await Seat.updateMany(
        { trip: trip._id },
        { $set: { deleted: true } },
        { session },
      );
      trip.deleted = true;
      await trip.save({ session });

      await session.commitTransaction();
      session.endSession();
    } else {
      await Seat.updateMany({ trip: trip._id }, { $set: { deleted: true } });
      trip.deleted = true;
      await trip.save();
    }

    return send(res, { msg: "Trip soft-deleted successfully" });
  } catch (err) {
    if (session) {
      await session.abortTransaction();
      session.endSession();
    }

    return send(res, {
      success: false,
      msg: err.message,
      status: 400,
    });
  }
};

exports.deleteAllTrips = async (req, res) => {
  try {
    if (process.env.NODE_ENV === "production") {
      return send(res, {
        success: false,
        msg: "Forbidden in production",
        status: 403,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    await Promise.all([
      Trip.updateMany({}, { $set: { deleted: true } }),
      Seat.updateMany({}, { $set: { deleted: true } }),
      Booking.updateMany({}, { $set: { deleted: true } }), // 🔥 بدل deleteMany
    ]);

    return send(res, {
      msg: "All trips, seats and bookings soft-deleted successfully",
    });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};
exports.deleteStationById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    // 🚫 منع الحذف لو المحطة مستخدمة في رحلات
    const used = await Trip.exists({
      $or: [{ fromStation: id }, { toStation: id }],
    });

    if (used) {
      return send(res, {
        success: false,
        msg: "Cannot delete station used in trips",
        status: 400,
      });
    }

    const station = await Station.findById(id);
    if (!station) {
      return send(res, {
        success: false,
        msg: "Station not found",
        status: 404,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    station.deleted = true;
    await station.save();

    return send(res, { msg: "Station soft-deleted successfully" });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};
exports.deleteAllStations = async (req, res) => {
  try {
    if (process.env.NODE_ENV === "production") {
      return send(res, {
        success: false,
        msg: "Not allowed in production",
        status: 403,
      });
    }

    const used = await Trip.exists({});
    if (used) {
      return send(res, {
        success: false,
        msg: "Cannot delete stations while trips exist",
        status: 400,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    await Station.updateMany({}, { $set: { deleted: true } });

    return send(res, { msg: "All stations soft-deleted successfully" });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.deleteSeatById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return send(res, { success: false, msg: "Invalid ID", status: 400 });
    }

    const seat = await Seat.findById(id);

    if (!seat) {
      return send(res, { success: false, msg: "Seat not found", status: 404 });
    }

    // 🚫 منع حذف المقاعد المحجوزة أو المحجوزة مؤقتًا
    if (seat.status === "reserved" || seat.status === "booked") {
      return send(res, {
        success: false,
        msg: "Cannot delete reserved or booked seat",
        status: 400,
      });
    }

    // 🚫 منع الحذف لو فيه تاريخ حجز مرتبط بالكرسي
    const hasBooking = await Booking.exists({ seats: seat._id });
    if (hasBooking) {
      return send(res, {
        success: false,
        msg: "Cannot delete seat with booking history",
        status: 400,
      });
    }

    // ✅ soft delete بدل الحذف النهائي
    seat.deleted = true;
    await seat.save();

    return send(res, { msg: "Seat soft-deleted successfully" });
  } catch (err) {
    return send(res, { success: false, msg: err.message, status: 500 });
  }
};

exports.deleteUserById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return send(res, {
        success: false,
        msg: "Invalid user ID",
        status: 400,
      });
    }

    const user = await User.findById(id);

    if (!user) {
      return send(res, {
        success: false,
        msg: "User not found",
        status: 404,
      });
    }

    const hasBookings = await Booking.exists({ user: id });
    if (hasBookings) {
      return send(res, {
        success: false,
        msg: "Cannot delete user with bookings",
        status: 400,
      });
    }

    await User.findByIdAndDelete(id);

    return send(res, {
      success: true,
      msg: "User deleted successfully",
      data: user,
    });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};
exports.databaseFreeUp = async (req, res) => {
  try {
    if (process.env.NODE_ENV === "production") {
      return send(res, {
        success: false,
        msg: "Forbidden in production",
        status: 403,
      });
    }

    // ✅ بدل الحذف النهائي، نعمل soft delete
    await Promise.all([
      Booking.updateMany({}, { $set: { deleted: true } }),
      Seat.updateMany({}, { $set: { deleted: true } }),
      Trip.updateMany({}, { $set: { deleted: true } }),
      Train.updateMany({}, { $set: { deleted: true } }),
      Station.updateMany({}, { $set: { deleted: true } }),
      User.deleteMany({ role: { $ne: "Admin" } }), // 🔥 المستخدمين غير الـ Admin يتم حذفهم نهائيًا
    ]);

    return send(res, { msg: "Database soft-cleared successfully" });
  } catch (err) {
    return send(res, {
      success: false,
      msg: err.message,
      status: 500,
    });
  }
};

/**بالضبط يا صالح 👌
لما تعمل soft delete (يعني مجرد تحديث الحقل deleted: true بدل ما تمسح المستند نهائيًا)، ده بيديك ميزة إنك تقدر:

تحدث مجموعتك (collection) بدل ما تعيد إنشائها من جديد: لأن البيانات لسه موجودة في الـ DB، بس متعلم عليها إنها محذوفة
*/

//----------------------
//! ADMIN METHODS (25)
//----------------------
//? CREATE
//? createStations
//? createStation
//? createTrains
//? createTrain
//? createTrips
//? createTrip
//? createSeats
//? createSeat
//? getAllTrains
//? getTrainById
//? getAllTrips
//? getTripById
//? getAllStations
//? getStationById
//? getAllUsers
//? getSeatsByTrainId
//? getSeatsByTripId
//? updateTripById
//? updateTrainById
//? updateStationById
//? updateSeatById
//? deleteTrip
//? deleteTrainById
//? deleteStationById
//? deleteSeatById
//? deleteAllTrips
//? deleteAllTrains
//? deleteAllStations
//? deleteAllSeats
//? databaseFreeUp
//---------------------
