const mongoose = require("mongoose");
const { randomUUID } = require("crypto");

const bookingSchema = new mongoose.Schema(
  {
    // =========================================
    // USER
    // =========================================
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // =========================================
    // TRIP (FULL ROUTE ONLY)
    // =========================================
    trip: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Trip",
      required: true,
      index: true,
    },

    // =========================================
    // SEGMENT-BASED SEATS (🔥 FIX)
    // =========================================
    bookingSegments: [
      {
        seat: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Seat",
          required: true,
        },

        fromStation: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Station",
          required: true,
        },

        toStation: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Station",
          required: true,
        },

        fromIndex: {
          type: Number,
          required: true,
        },

        toIndex: {
          type: Number,
          required: true,
        },

        price: {
          type: Number,
          required: true,
        },
      },
    ],

    // =========================================
    // PASSENGERS (FIXED LINK)
    // =========================================
    passengers: [
      {
        name: {
          type: String,
          required: true,
          trim: true,
        },

        middleName: String,
        phone: String,
        email: { type: String, lowercase: true, trim: true },

        nationalId: String,
        nationality: String,
        profileType: String,
        age: Number,

        gender: {
          type: String,
          enum: ["male", "female"],
        },

        // 🔥 FIX: link passenger to booking segment, NOT seat directly
        bookingSegmentIndex: {
          type: Number,
          required: true,
        },

        ticketCode: {
          type: String,
          index: true,
        },

        ticketPrice: {
          type: Number,
          default: 0,
        },

        cancelled: {
          type: Boolean,
          default: false,
        },

        cancelledAt: Date,
        cancelledBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },

        refunded: {
          type: Boolean,
          default: false,
        },

        refundPending: {
          type: Boolean,
          default: false,
        },
      },
    ],

    // =========================================
    // PAYMENT
    // =========================================
    paymentStatus: {
      type: String,
      enum: [
        "pending",
        "paid",
        "failed",
        "refund_pending",
        "refunded",
        "partial_refunded",
        "refund_failed",
      ],
      default: "pending",
      index: true,
    },

    transactionId: {
      type: String,
      sparse: true,
      index: true,
    },

    paidAt: Date,

    refundedAt: Date,

    // =========================================
    // STATUS
    // =========================================
    status: {
      type: String,
      enum: ["active", "cancelled", "completed", "cancelling"],
      default: "active",
      index: true,
    },

    cancelledAt: Date,
    completedAt: Date,

    // =========================================
    // QR / TICKET
    // =========================================
    qrCode: String,

    used: {
      type: Boolean,
      default: false,
      index: true,
    },

    usedAt: Date,

    // =========================================
    // BOOKING REF
    // =========================================
    bookingRef: {
      type: String,
      unique: true,
      index: true,
    },

    // =========================================
    // EXPIRATION
    // =========================================
    expiresAt: {
      type: Date,
      index: true,
    },

    deleted: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

// =========================================
// INDEXES
// =========================================
bookingSchema.index({ user: 1, createdAt: -1 });
bookingSchema.index({ trip: 1, status: 1 });
bookingSchema.index({ "passengers.email": 1 });
bookingSchema.index({ bookingRef: 1 });
bookingSchema.index({ paymentStatus: 1, status: 1 });
bookingSchema.index({ expiresAt: 1 });

// =========================================
// BOOKING REF
// =========================================
bookingSchema.pre("save", function (next) {
  if (!this.bookingRef) {
    this.bookingRef = "BK-" + randomUUID();
  }
  next();
});

module.exports = mongoose.model("Booking", bookingSchema);
