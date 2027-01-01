const express = require('express');
const authController = require('../controllers/authController');
const mediaController = require('../controllers/mediaController');

const router = express.Router();
const writeGuard = [
  authController.protect,
  authController.restrictTo('admin', 'moderator', 'owner'),
];

router.route('/top-5-media').get(mediaController.getTopFive);

router.route('/media-stats').get(mediaController.getMediaStats);
router.route('/media-by/:year').get(mediaController.getMediaCountByReleaseDate);
router
  .route('/')
  .get(mediaController.getAllMedia)
  .post(...writeGuard, mediaController.createMedia);

router
  .route('/:id')
  .get(mediaController.getMedia)
  .patch(...writeGuard, mediaController.updateMedia)
  .delete(...writeGuard, mediaController.deleteMedia);

module.exports = router;
