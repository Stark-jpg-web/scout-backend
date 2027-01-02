const router = require('express').Router();
const auth = require('../controllers/authController');
const optional = require('../controllers/discussionController').optionalViewer;
const controller = require('../controllers/listController');
const { writeLimiter } = require('../controllers/profileController');
const List = require('../models/customListModel');
const ListRating = require('../models/customListRatingModel');
const ListComment = require('../models/customListCommentModel');
const Spotlight = require('../models/listSpotlightModel');
const Popularity = require('../models/listMediaPopularityModel');

let ready;
router.use(async (req, res, next) => {
  try {
    ready ||= Promise.all([
      List.init(),
      ListRating.init(),
      ListComment.init(),
      Spotlight.init(),
      Popularity.init(),
    ]);
    await ready;
    next();
  } catch (error) {
    ready = null;
    next(error);
  }
});
router.get('/', optional, controller.directory);
router.get('/:id/community', optional, controller.community);
router.get('/:id', optional, controller.detail);
router.post('/', auth.protect, writeLimiter, controller.create);
router.put('/:id/rating', auth.protect, writeLimiter, controller.rate);
router.post(
  '/:id/comments',
  auth.protect,
  writeLimiter,
  controller.createComment,
);
router.patch(
  '/:id/comments/:commentId',
  auth.protect,
  writeLimiter,
  controller.updateComment,
);
router.delete(
  '/:id/comments/:commentId',
  auth.protect,
  writeLimiter,
  controller.removeComment,
);
router.patch('/:id', auth.protect, writeLimiter, controller.update);
router.delete('/:id', auth.protect, writeLimiter, controller.remove);
module.exports = router;
