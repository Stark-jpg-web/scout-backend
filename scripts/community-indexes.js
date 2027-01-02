const mongoose = require('mongoose');
const { connect } = require('../utils/database');

async function main() {
  await connect();
  await require('../models/reportModel').createIndexes();
  await require('../models/notificationModel').createIndexes();
  await require('../models/replyModel').createIndexes();
  await require('../models/followModel').createIndexes();
  await require('../models/blockModel').createIndexes();
  await require('../models/conversationModel').createIndexes();
  await require('../models/messageModel').createIndexes();
  await require('../models/realtimeOutboxModel').createIndexes();
  console.log('Community indexes ready');
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
