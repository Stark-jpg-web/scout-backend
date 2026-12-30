require('../utils/loadEnvironment');
const fs = require('fs/promises');
const path = require('path');
const mongoose = require('mongoose');
const database = require('../utils/database');
const storage = require('../utils/avatarStorage');
const User = require('../models/userModel');

async function migrate() {
  if (
    ![
      process.env.CLOUDINARY_CLOUD_NAME,
      process.env.CLOUDINARY_API_KEY,
      process.env.CLOUDINARY_API_SECRET,
    ].every(Boolean)
  )
    throw new Error(
      'Configure all three Cloudinary environment variables first.',
    );
  await database.connect();
  const users = await User.find({ 'avatar.storageKey': /^[a-f\d-]+\.webp$/ })
    .select('+avatar.storageKey')
    .lean();
  let migrated = 0;
  let skipped = 0;
  await users.reduce(async (previous, user) => {
    await previous;
    let avatar;
    try {
      const buffer = await fs.readFile(
        path.join(__dirname, '../public/img/avatars', user.avatar.storageKey),
      );
      avatar = await storage.upload(buffer);
      const result = await User.updateOne(
        { _id: user._id, 'avatar.storageKey': user.avatar.storageKey },
        { $set: { avatar } },
      );
      if (result.matchedCount) migrated += 1;
      else {
        await storage.remove(avatar.storageKey);
        skipped += 1;
      }
    } catch {
      skipped += 1;
      if (avatar) await storage.remove(avatar.storageKey).catch(() => {});
    }
  }, Promise.resolve());
  console.log(
    `Avatar migration finished. Migrated ${migrated}. Skipped ${skipped}. Local files retained.`,
  );
  if (skipped) process.exitCode = 1;
}
migrate()
  .catch(() => {
    console.error(
      'Avatar migration failed. Check Cloudinary, MongoDB and local files.',
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
