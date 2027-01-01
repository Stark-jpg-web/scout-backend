const crypto = require('crypto');
const mongoose = require('mongoose');
const purge = require('../utils/purgeAccounts');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');

exports.purge = catchAsync(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  if (
    !secret ||
    supplied.length !== expected.length ||
    !crypto.timingSafeEqual(supplied, expected)
  )
    throw new AppError('Unauthorized maintenance request.', 401);
  const locks = mongoose.connection.collection('maintenanceLocks');
  const owner = crypto.randomUUID();
  const now = new Date();
  let lock;
  try {
    lock = await locks.findOneAndUpdate(
      { _id: 'purge', expiresAt: { $lte: now } },
      { $set: { owner, expiresAt: new Date(Date.now() + 90000) } },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  if (!lock) return res.json({ status: 'busy' });
  try {
    res.json({ status: 'success', data: await purge() });
  } finally {
    await locks.deleteOne({ _id: 'purge', owner });
  }
});
