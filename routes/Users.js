const express = require("express");
const router = express.Router();
const ServicesController = require("../controllers/Services");
const { authMiddleware } = require("../middleware/auth");

const userOnly = [authMiddleware];

const Trip = require("../models/Trip");

// استدعاء الدالة من نفس الملف أو من controller
const updateAllTrips = async () => {
  try {
    console.log("Updating all trips to start from today...");

<<<<<<< HEAD
    const trips = await Trip.find().sort({ departureDate: 1 });
    if (!trips.length) {
      console.log("No trips found");
      return;
    }

    // البداية من اليوم الحالي الساعة 7 صباحًا
    const today = new Date();
    today.setHours(7, 0, 0, 0);

    for (let i = 0; i < trips.length && i < 30; i++) {
      // كل رحلة تزحزح يوم واحد للأمام
      const newDeparture = new Date(today);
      newDeparture.setDate(today.getDate() + i);

      const newArrival = new Date(newDeparture.getTime() + 12 * 60 * 60 * 1000);

      // لو عندها stops نزحزحها بنفس الفرق
      let updatedStops = [];
      if (Array.isArray(trips[i].stops)) {
        updatedStops = trips[i].stops.map((stop, idx) => {
          const arrival = new Date(
            newDeparture.getTime() +
              (idx * 2 * 60 * 60 * 1000 + 30 * 60 * 1000),
          );
          const departure = new Date(arrival.getTime() + 10 * 60 * 1000);
          return { ...stop, arrivalTime: arrival, departureTime: departure };
        });
      }

      await Trip.updateOne(
        { _id: trips[i]._id },
        {
          departureDate: newDeparture,
          arrivalDate: newArrival,
          stops: updatedStops,
          deleted: false,
          status: "scheduled",
          updatedAt: new Date(),
        },
      );
    }

    console.log("All trips updated to start from today");
  } catch (err) {
    console.error("Error updating trips:", err.message);
  }
};

// =====================================================
// Route لتشغيل التحديث مرة واحدة
// =====================================================
router.post("/updateAllTrips", async (req, res) => {
  try {
    await updateAllTrips();
    res.json({ success: true, msg: "All trips updated to start from today" });
  } catch (err) {
    res.status(500).json({ success: false, msg: err.message });
  }
});

router.get("/trips/search", ServicesController.searchTrips);

router.get("/trips/:tripId/route", ServicesController.getTripRoute);
router.get("/stations", ServicesController.getAllStations);
router.get("/trips/seats", ServicesController.getSeatsByTrip);
router.post(
  "/seats/:seatId/hold",
  ServicesController.bookOrHoldSeatWithPayment,
);

router.post("/bookings", ...userOnly, ServicesController.getMyBookById);
router.delete("/bookings/:id", ServicesController.cancelBooking);
=======
router.post("/payment", ...userOnly, usersController.confirmPayment);
// router.post("/payment/confirm", ...userOnly, usersController.paymobWebhook);
router.get("/bookings", ...userOnly, usersController.getMyBooks);
router.delete("/bookings/:id", ...userOnly, usersController.cancelBooking);
>>>>>>> 5c85004168a9b2937b627e2300cc7c235e2cf9db

module.exports = router;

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
