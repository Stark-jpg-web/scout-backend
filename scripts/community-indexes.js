const mongoose = require('mongoose');
const Library = require('../models/libraryModel');
const RealtimeOutbox = require('../models/realtimeOutboxModel');
const Message = require('../models/messageModel');
const Conversation = require('../models/conversationModel');
const Block = require('../models/blockModel');
const Follow = require('../models/followModel');
const Reply = require('../models/replyModel');
const Notification = require('../models/notificationModel');
const Report = require('../models/reportModel');
const { connect } = require('../utils/database');

async function main() {
  await connect();
  await Library.createIndexes();
  await Report.createIndexes();
  await Notification.createIndexes();
  await Reply.createIndexes();
  await Follow.createIndexes();
  await Block.createIndexes();
  await Conversation.createIndexes();
  await Message.createIndexes();
  await RealtimeOutbox.createIndexes();
  console.log('Community indexes ready');
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
