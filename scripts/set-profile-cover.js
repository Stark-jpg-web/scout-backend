// Run from a trusted deployment environment with the existing DATABASE configuration.
const mongoose = require('mongoose');
const { connect } = require('../utils/database');
const User = require('../models/userModel');

async function main() {
  const email = process.argv[2];
  if (!email)
    throw new Error('Usage: node scripts/set-profile-cover.js <account-email>');
  await connect();
  const user = await User.findOneAndUpdate(
    { email: email.trim().toLowerCase() },
    { $set: { banner: { artwork: 'scout-black-hole', position: 50 } } },
    { new: true, runValidators: true },
  );
  if (!user) throw new Error('Existing account not found');
  console.log('Cover updated for account', String(user._id));
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
