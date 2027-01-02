const Block = require('../models/blockModel');
const Notification = require('../models/notificationModel');

exports.notify = async ({
  recipient,
  actor,
  key,
  type,
  url,
  badge,
  session,
}) => {
  if (!recipient || String(recipient) === String(actor)) return;
  if (
    actor &&
    !['report', 'moderation', 'badge'].includes(type) &&
    (await Block.exists({
      $or: [
        { blocker: actor, blocked: recipient },
        { blocker: recipient, blocked: actor },
      ],
    }).session(session || null))
  )
    return;
  await Notification.updateOne(
    { recipient, key },
    {
      $setOnInsert: {
        type,
        url,
        actor,
        ...(badge ? { badge } : {}),
      },
    },
    { upsert: true, session },
  );
};
