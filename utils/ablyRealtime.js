const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const Outbox = require('../models/realtimeOutboxModel');
const AppError = require('./appError');

const channelFor = (id) => `scout:inbox:${id}`;
function configuration() {
  const key = (process.env.ABLY_API_KEY || '').trim();
  const separator = key.indexOf(':');
  if (separator < 1 || separator === key.length - 1) return null;
  return {
    key,
    name: key.slice(0, separator),
    secret: key.slice(separator + 1),
  };
}
exports.configured = () => !!configuration();
exports.connection = (userId) => {
  const config = configuration();
  if (!config)
    throw new AppError('Live messaging is awaiting configuration.', 503);
  const channel = channelFor(userId);
  const token = jwt.sign(
    {
      'x-ably-clientId': String(userId),
      'x-ably-capability': JSON.stringify({ [channel]: ['subscribe'] }),
    },
    config.secret,
    { algorithm: 'HS256', keyid: config.name, expiresIn: '5m' },
  );
  return { token, channel, expiresAt: Date.now() + 300000 };
};
exports.enqueue = (participants, session) =>
  Outbox.create(
    participants.map((recipient) => ({ recipient })),
    { session, ordered: true },
  );
exports.flush = async (recipient) => {
  const config = configuration();
  if (!config) return false;
  // Coalesce receipts into one content-free invalidation per recipient.
  const rows = await Outbox.find({
    recipient,
    leaseUntil: { $lte: new Date() },
  })
    .sort({ _id: 1 })
    .limit(50)
    .lean();
  if (!rows.length) return true;
  const ids = rows.map((row) => row._id);
  const leaseUntil = new Date(Date.now() + 10000);
  const leaseId = crypto.randomUUID();
  await Outbox.updateMany(
    { _id: { $in: ids }, leaseUntil: { $lte: new Date() } },
    { $set: { leaseUntil, leaseId } },
  );
  const claimed = await Outbox.find({ _id: { $in: ids }, leaseId })
    .select('_id')
    .lean();
  if (!claimed.length) return true;
  const owned = { _id: { $in: claimed.map((row) => row._id) }, leaseId };
  try {
    const response = await fetch(
      `https://rest.ably.io/channels/${encodeURIComponent(channelFor(recipient))}/messages?clientType=server`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(config.key).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'inbox.changed', data: '{}' }),
        signal: AbortSignal.timeout(2000),
      },
    );
    if (!response.ok) throw new Error('Realtime publish unavailable');
    await Outbox.deleteMany(owned);
    return true;
  } catch {
    await Outbox.updateMany(owned, { $set: { leaseUntil: new Date(0) } });
    return false;
  }
};
