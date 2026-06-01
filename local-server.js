const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

// Allow Admin.js to populate 'routeStops.station' even though it's not in the Trip schema
mongoose.set('strictPopulate', false);

// Helper to parse MongoDB Extended JSON (like $oid and $date)
function parseExtendedJson(obj) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) {
    return obj.map(parseExtendedJson);
  }
  if (typeof obj === "object") {
    if ("$oid" in obj) {
      return new mongoose.Types.ObjectId(obj.$oid);
    }
    if ("$date" in obj) {
      if (typeof obj.$date === "object" && "$numberLong" in obj.$date) {
        return new Date(parseInt(obj.$date.$numberLong, 10));
      }
      return new Date(obj.$date);
    }
    if ("$numberLong" in obj) {
      return parseInt(obj.$numberLong, 10);
    }
    if ("$numberInt" in obj) {
      return parseInt(obj.$numberInt, 10);
    }
    if ("$numberDouble" in obj) {
      return parseFloat(obj.$numberDouble);
    }
    const newObj = {};
    for (const key in obj) {
      newObj[key] = parseExtendedJson(obj[key]);
    }
    return newObj;
  }
  return obj;
}

async function start() {
  const dbPath = "C:\\Users\\USERR\\.gemini\\antigravity-ide\\db-data";
  if (!fs.existsSync(dbPath)) {
    fs.mkdirSync(dbPath, { recursive: true });
  }

  console.log("⚡ Starting persistent local MongoDB at:", dbPath);
  global.mongoServer = await MongoMemoryServer.create({
    instance: {
      dbPath: dbPath,
      storageEngine: "wiredTiger",
      args: ["--nojournal"]
    },
    binary: {
      version: "4.4.29"
    }
  });
  const mongoUri = global.mongoServer.getUri();
  console.log(`✅ Persistent MongoDB running at: ${mongoUri}`);

  // Connect to check if seeding is needed
  await mongoose.connect(mongoUri);

  // Load models
  const User = require("./models/User");
  const Station = require("./models/Station");
  const Train = require("./models/Train");
  const Trip = require("./models/Trip");
  const Seat = require("./models/Seat");

  const stationsCount = await Station.countDocuments();
  if (stationsCount > 0) {
    console.log("💾 Database already contains data. Skipping seeding.");
  } else {
    console.log("📡 Connected to empty local database. Seeding data...");

    const seedFiles = [
      { file: "users.json", model: User, name: "Users" },
      { file: "stations.json", model: Station, name: "Stations" },
      { file: "trains.json", model: Train, name: "Trains" },
      { file: "trips.json", model: Trip, name: "Trips" },
    ];

    for (const { file, model, name } of seedFiles) {
      const filePath = path.join(__dirname, file);
      if (fs.existsSync(filePath)) {
        console.log(`⏳ Seeding ${name} from ${file}...`);
        const rawData = fs.readFileSync(filePath, "utf-8");
        if (rawData.trim()) {
          let parsed = parseExtendedJson(JSON.parse(rawData));
          
          // Manual simulation of pre-save hooks because insertMany bypasses them
          if (name === "Trains") {
            parsed = parsed.map(doc => {
              doc.totalSeats =
                (doc.classes?.VIP || 0) +
                (doc.classes?.First || 0) +
                (doc.classes?.Second || 0);
              doc.searchableName = (doc.name || "").toLowerCase();
              return doc;
            });
          } else if (name === "Stations") {
            parsed = parsed.map(doc => {
              doc.normalizedName = (doc.name || "").toLowerCase().trim();
              return doc;
            });
          } else if (name === "Trips") {
            parsed = parsed.map(doc => {
              doc.route = doc.route || new mongoose.Types.ObjectId();
              doc.fromIndex = doc.fromIndex !== undefined ? doc.fromIndex : 0;
              doc.toIndex = doc.toIndex !== undefined ? doc.toIndex : 1;
              if (doc.durationMinutes === undefined) {
                const dep = new Date(doc.departureDate);
                const arr = new Date(doc.arrivalDate);
                doc.durationMinutes = Math.round((arr - dep) / (1000 * 60)) || 60;
              }
              return doc;
            });
          }

          await model.insertMany(parsed);
          console.log(`✅ Seeded ${parsed.length} ${name}`);
        }
      } else {
        console.log(`⚠️ Seed file ${file} not found, skipping.`);
      }
    }

    // Generate seats dynamically for all seeded trips to ensure they have correct Window/Aisle layout
    console.log("⏳ Generating realistic physical seats for all seeded trips...");
    const seededTrips = await Trip.find({ deleted: false });
    const allTrains = await Train.find({ deleted: false });
    const trainMap = new Map(allTrains.map(t => [t._id.toString(), t]));

    let totalGeneratedSeats = 0;
    for (const trip of seededTrips) {
      const trainDoc = trainMap.get(trip.train.toString());
      if (trainDoc) {
        const seats = [];
        let seatNumber = 1;
        const basePrice = trip.price || 100;

        // 1. VIP Class (2+1 Layout)
        const vipCount = trainDoc.classes?.VIP || 0;
        for (let i = 0; i < vipCount; i++) {
          const posInGroup = i % 3;
          const seatType = posInGroup === 1 ? 'Aisle' : 'Window';
          seats.push({
            trip: trip._id,
            train: trainDoc._id,
            seatNumber: seatNumber++,
            classType: 'VIP',
            seatType,
            status: 'available',
            price: Math.round(basePrice * 1.5),
            deleted: false,
          });
        }

        // 2. First Class (2+1 Layout)
        const firstCount = trainDoc.classes?.First || 0;
        for (let i = 0; i < firstCount; i++) {
          const posInGroup = i % 3;
          const seatType = posInGroup === 1 ? 'Aisle' : 'Window';
          seats.push({
            trip: trip._id,
            train: trainDoc._id,
            seatNumber: seatNumber++,
            classType: 'First',
            seatType,
            status: 'available',
            price: Math.round(basePrice * 1.2),
            deleted: false,
          });
        }

        // 3. Second Class (2+2 Layout)
        const secondCount = trainDoc.classes?.Second || 0;
        for (let i = 0; i < secondCount; i++) {
          const posInGroup = i % 4;
          const seatType = (posInGroup === 0 || posInGroup === 3) ? 'Window' : 'Aisle';
          seats.push({
            trip: trip._id,
            train: trainDoc._id,
            seatNumber: seatNumber++,
            classType: 'Second',
            seatType,
            status: 'available',
            price: basePrice,
            deleted: false,
          });
        }

        if (seats.length > 0) {
          await Seat.insertMany(seats);
          totalGeneratedSeats += seats.length;
        }
      }
    }
    console.log(`✅ Dynamically generated ${totalGeneratedSeats} layout seats for ${seededTrips.length} seeded trips!`);
    console.log("🎉 Database seeding complete!");
  }
  
  // Disconnect so index.js can establish its own connection cleanly
  await mongoose.disconnect();

  // Set environment variables for index.js
  process.env.MONGO_URI = mongoUri;
  process.env.JWT_SECRET = process.env.JWT_SECRET || "dev_secret_key_1234567890";
  process.env.EMAIL_USER = process.env.EMAIL_USER || "dev@trainbooking.local";
  process.env.EMAIL_PASS = process.env.EMAIL_PASS || "dev_password";
  process.env.EMAIL_SECRET = process.env.EMAIL_SECRET || "dev_email_secret";
  process.env.PORT = process.env.PORT || "3000";
  process.env.IS_PRIMARY = process.env.IS_PRIMARY || "true";

  console.log("🚀 Starting the application server...");
  require("./index");
}

start().catch((err) => {
  console.error("❌ Failed to start local server:", err);
  process.exit(1);
});
