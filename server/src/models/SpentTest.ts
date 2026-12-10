import { Schema, model } from 'mongoose';

/**
 * A deleted test still counts towards the daily limit (its speech recognition
 * and scoring were paid for). Removed by MongoDB 24 hours after the test began.
 */
const spentTestSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    ip: { type: String, default: '', index: true },
    startedAt: { type: Date, required: true, expires: 24 * 60 * 60 },
  },
  { versionKey: false },
);

export const SpentTest = model('SpentTest', spentTestSchema);
