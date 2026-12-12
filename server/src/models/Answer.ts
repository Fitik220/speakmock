import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

export const STT_STATUSES = ['pending', 'processing', 'done', 'failed', 'empty'] as const;
export type SttStatus = (typeof STT_STATUSES)[number];

const wordSchema = new Schema({ word: String, start: Number, end: Number }, { _id: false });
const segmentSchema = new Schema(
  { text: String, start: Number, end: Number, avgLogprob: Number, noSpeechProb: Number },
  { _id: false },
);

const answerSchema = new Schema(
  {
    /** Client-generated id; uploads are idempotent on it. */
    answerId: { type: String, required: true, unique: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'TestSession', required: true, index: true },
    part: { type: String, enum: ['p1', 'p2', 'p3'], required: true },
    questionId: { type: String, required: true },
    questionText: { type: String, default: '' },
    /** For follow-ups (questionId "followup:<id>"): the question they belong to. */
    parentQuestionId: { type: String, default: '' },
    audioPath: { type: String, default: '' },
    /** Set when the recording was removed after AUDIO_RETENTION_DAYS. */
    audioDeletedAt: { type: Date, default: null },
    mimeType: { type: String, default: '' },
    durationMs: { type: Number, default: 0 },
    /** Time above the client's speech threshold; null = not measured. */
    speechMs: { type: Number, default: null },
    endedBy: { type: String, enum: ['user', 'silence', 'timeLimit'], default: 'user' },
    repeatsUsed: { type: Number, default: 0 },
    noResponse: { type: Boolean, default: false },
    stt: {
      status: { type: String, enum: STT_STATUSES, default: 'pending', index: true },
      text: { type: String, default: '' },
      provider: { type: String, default: '' },
      /** um/uh survive in the transcript — only Groq honours the filler prompt. */
      fillersReliable: { type: Boolean, default: false },
      words: { type: [wordSchema], default: [] },
      segments: { type: [segmentSchema], default: [] },
      error: { type: String, default: '' },
      attempts: { type: Number, default: 0 },
    },
    createdAt: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);

export type AnswerDoc = InferSchemaType<typeof answerSchema> & { _id: Types.ObjectId };
export const Answer = model('Answer', answerSchema);
