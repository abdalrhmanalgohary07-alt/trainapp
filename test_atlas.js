const mongoose = require("mongoose");
const uri = "mongodb+srv://ahmedalg_db_user:fwbSqYER82OFEDno@cluster0.dgruiji.mongodb.net/trainbooking?retryWrites=true&w=majority";

mongoose.connect(uri)
  .then(async () => {
    console.log("Success connecting to MongoDB Atlas!");
    const collections = await mongoose.connection.db.listCollections().toArray();
    console.log("Collections:", collections.map(c => c.name));
    await mongoose.disconnect();
    process.exit(0);
  })
  .catch(err => {
    console.error("Connection error:", err.message);
    process.exit(1);
  });
