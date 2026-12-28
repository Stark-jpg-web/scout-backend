const express = require('express');
const authController = require('../controllers/authController');
const libraryController = require('../controllers/libraryController');
const { syncLimiter } = require('../middlewares/rateLimits');

const libraryRouter = express.Router();
const ratingRouter = express.Router();

libraryRouter.use(authController.protect);
ratingRouter.use(authController.protect);

libraryRouter.route('/').get(libraryController.getLibrary);
libraryRouter.post('/sync', syncLimiter, libraryController.syncGuestLibrary);

libraryRouter
  .route('/favorites/:mediaId')
  .post(libraryController.addFavorite)
  .delete(libraryController.removeFavorite);

libraryRouter
  .route('/watchlist/:mediaId')
  .post(libraryController.addWatchlist)
  .delete(libraryController.removeWatchlist);

ratingRouter
  .route('/:mediaId')
  .post(libraryController.setRating)
  .delete(libraryController.removeRating);

module.exports = { libraryRouter, ratingRouter };
