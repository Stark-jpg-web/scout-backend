require('../utils/loadEnvironment');
const mongoose = require('mongoose');
const { connect } = require('../utils/database');
const User = require('../models/userModel');
const Campaign = require('../models/badgeCampaignModel');
const Audit = require('../models/adminAuditModel');
const EmailSequence = require('../models/emailSequenceModel');
const EmailDelivery = require('../models/emailDeliveryModel');
const Identity = require('../models/badgeIdentityModel');

async function main() {
  await connect();
  await Promise.all([
    Campaign.init(),
    Audit.init(),
    EmailSequence.init(),
    EmailDelivery.init(),
    Identity.init(),
  ]);
  if (process.argv.includes('--launch')) {
    await Campaign.updateOne(
      { _id: 'early-bird' },
      { $setOnInsert: { startsAt: new Date(), awardedCount: 0 } },
      { upsert: true },
    );
    console.log(
      'Founding 50 campaign initialized; existing launch date and allocation preserved.',
    );
  }
  const developer = await User.findOne({
    email: 'adelashrafmuhammed@gmail.com',
    emailVerifiedAt: { $ne: null },
  });
  if (!developer) {
    console.log(
      'Developer badge not awarded: designated account must verify its email first.',
    );
    return;
  }
  const binding = await Identity.findOneAndUpdate(
    { _id: 'scout' },
    { $setOnInsert: { user: developer._id } },
    { upsert: true, returnDocument: 'after' },
  );
  if (String(binding.user) !== String(developer._id)) {
    console.log(
      'Scout badge remains bound to its original account ID; reassignment refused.',
    );
    return;
  }
  const result = await User.updateOne(
    { _id: developer._id, 'badges.key': { $ne: 'scout' } },
    {
      $push: { badges: { key: 'scout', awardedAt: new Date() } },
      $set: { equippedBadge: 'scout' },
    },
  );
  console.log(
    result.modifiedCount
      ? 'Scout badge awarded to verified developer account.'
      : 'Scout badge already awarded; equipped choice preserved.',
  );
  // Explicit, local operator-only bootstrap; badge ownership itself never grants authority.
  if (process.argv.includes('--bootstrap-owner')) {
    const existingOwner = await User.exists({ role: 'owner' });
    if (!existingOwner && developer.role === 'admin') {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await User.updateOne(
            { _id: developer._id, role: 'admin' },
            { $set: { role: 'owner' }, $inc: { sessionVersion: 1 } },
            { session },
          );
          await Audit.create(
            [
              {
                administrator: developer._id,
                targetUser: developer._id,
                action: 'owner.bootstrap',
                reason:
                  'Explicit local operator bootstrap of the existing verified administrator.',
              },
            ],
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      console.log(
        'Existing verified administrator bootstrapped as owner. Sign in again.',
      );
    } else
      console.log(
        'Owner bootstrap skipped: an owner already exists or designated account is not an administrator.',
      );
  }
}
main()
  .catch(() => {
    console.error(
      'Badge setup failed. Check database access and configuration.',
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
