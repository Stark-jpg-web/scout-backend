const Notification = require('../models/notificationModel');
exports.notify = async ({ recipient, actor, key, type, url, session }) => {
  if (!recipient || String(recipient) === String(actor)) return;
  await Notification.updateOne(
    { recipient, key },
    { $setOnInsert: { type, url } },
    { upsert: true, session },
  );
};
