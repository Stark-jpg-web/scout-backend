const crypto = require('crypto');
const mongoose = require('mongoose');
const Sequence = require('../models/emailSequenceModel');
const Delivery = require('../models/emailDeliveryModel');
const { sendEmail } = require('./email');
const emailVariants = require('./emailVariants');

// SMTP has no idempotency primitive. Never automatically retry ambiguous submissions.
module.exports = async (category, recipient, factory) => {
  if (mongoose.connection.readyState !== 1) {
    if (process.env.NODE_ENV === 'production')
      throw new Error('Email state unavailable');
    return sendEmail(factory(0));
  }
  const id = crypto
    .createHash('sha256')
    .update(`${category}:${recipient.trim().toLowerCase()}`)
    .digest('hex');
  await Sequence.updateOne(
    { _id: id },
    { $setOnInsert: { nextVariant: 0 } },
    { upsert: true },
  ).catch((error) => {
    if (error.code !== 11000) throw error;
  });
  const lock = crypto.randomUUID();
  const sequence = await Sequence.findOneAndUpdate(
    { _id: id, lock: { $exists: false }, uncertain: { $ne: true } },
    { $set: { lock, lockedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!sequence) {
    const error = new Error(
      'Submission in progress or awaiting reconciliation',
    );
    error.code = 'EMAIL_BUSY';
    throw error;
  }
  const variantCount = emailVariants.counts[category] || 3;
  const variant = sequence.nextVariant % variantCount;
  const log = {
    category,
    variant,
    provider: process.env.EMAIL_PROVIDER || 'auto',
  };
  let accepted = false;
  try {
    const result = await sendEmail(factory(variant));
    accepted = true;
    await Sequence.updateOne(
      { _id: id, lock },
      { $inc: { nextVariant: 1 }, $unset: { lock: 1, lockedAt: 1 } },
    );
    await Delivery.create({
      ...log,
      status: 'accepted',
      messageId: String(result?.messageId || '')
        .replace(/[^a-zA-Z0-9@._<>-]/g, '')
        .slice(0, 200),
    });
    return result;
  } catch (error) {
    const code = /^[A-Z_0-9]{1,40}$/.test(error.code || '')
      ? error.code
      : 'SUBMISSION_FAILED';
    const uncertain =
      accepted || ['ETIMEDOUT', 'ESOCKET', 'ECONNECTION'].includes(code);
    if (!accepted)
      await Sequence.updateOne(
        { _id: id, lock },
        { $set: { uncertain }, $unset: { lock: 1, lockedAt: 1 } },
      );
    let status = uncertain ? 'unknown' : 'rejected';
    if (accepted) status = 'accepted_state_unconfirmed';
    await Delivery.create({ ...log, code, status }).catch(() => {});
    if (accepted) return { accepted: true };
    throw error;
  }
};
