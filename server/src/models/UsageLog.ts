import { Schema, model } from 'mongoose';

const usageLogSchema = new Schema(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'TestSession', index: true },
    kind: { type: String, enum: ['stt', 'llm', 'tts'], required: true },
    /** What an LLM call was for: score | followup. */
    purpose: { type: String, default: '' },
    audioSeconds: { type: Number, default: 0 },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
    /** Part of tokensIn served from the provider's prompt cache. */
    tokensCached: { type: Number, default: 0 },
    costUsd: { type: Number, default: 0 },
    /** true = computed from a list price, not reported by the provider. */
    costIsEstimate: { type: Boolean, default: false },
    model: { type: String, default: '' },
    provider: { type: String, default: '' },
    createdAt: { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false },
);

export const UsageLog = model('UsageLog', usageLogSchema);
