const { connect } = require('../utils/database');
const mongoose = require('mongoose');
async function main() {
  await connect();
  await require('../models/reportModel').createIndexes();
  await require('../models/notificationModel').createIndexes();
  await require('../models/followModel').createIndexes();
  await require('../models/blockModel').createIndexes();
  console.log('Community indexes ready');
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
