import { Schema, model, type InferSchemaType } from 'mongoose';

const testSessionSchema = new Schema(
  {
    clientSessionId: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    /** For the per-IP daily limit. */
    ip: { type: String, default: '', index: true },
    mode: { type: String, enum: ['full', 'p1', 'p2', 'p3'], required: true },
    practiceMode: { type: Boolean, default: true },
    part2CardId: { type: String, default: '' },
    voice: { type: String, default: '' },
    status: {
      type: String,
      enum: ['active', 'finished', 'abandoned'],
      default: 'active',
    },
    startedAt: { type: Date, default: () => new Date(), index: true },
    finishedAt: { type: Date, default: null },
    /** Test time without pauses, from the client. null in tests before Stage 7. */
    durationMs: { type: Number, default: null },
    /** Made while developing: `npm run db:purge-dev` removes it. */
    isDev: { type: Boolean, default: false, index: true },
  },
  { versionKey: false },
);

export type TestSessionDoc = InferSchemaType<typeof testSessionSchema>;
export const TestSession = model('TestSession', testSessionSchema);
