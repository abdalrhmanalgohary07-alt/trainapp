const mongoose = require("mongoose");

const trainSchema = new mongoose.Schema(
  {
    number: {
      type: Number,
      unique: true,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["VIP", "Spanish", "French", "Russian", "Talgo"],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["active", "maintenance", "disabled"],
      default: "active",
      index: true,
    },
    classes: {
      VIP: { type: Number, default: 0 },
      First: { type: Number, default: 0 },
      Second: { type: Number, default: 0 },
    },
    layout: {
      type: String,
      enum: ["standard", "talgo_first", "talgo_second"],
      default: "standard",
    },
    seats: { type: Number, required: true, min: 1 },

    // ✅ soft delete flag
    deleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

trainSchema.virtual("displayName").get(function () {
  return `${this.name} (#${this.number})`;
});

trainSchema.set("toJSON", { virtuals: true });

module.exports = mongoose.model("Train", trainSchema);
