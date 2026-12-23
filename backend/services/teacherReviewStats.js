'use strict';

const REVIEW_CATEGORY_KEYS = Object.freeze(['teaching', 'patience', 'communication', 'punctuality']);

/**
 * Pure all-time aggregation over the teacher's approved reviews.
 * The dashboard list is paged to the latest 50, so stats must be computed from
 * a complete projection over every approved review instead of that page.
 */
function aggregateTeacherReviewStats(reviews) {
  const ratingBreakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  const catSums = { teaching: 0, patience: 0, communication: 0, punctuality: 0 };
  const catCounts = { teaching: 0, patience: 0, communication: 0, punctuality: 0 };
  let totalReviews = 0;
  let ratingSum = 0;

  for (const raw of Array.isArray(reviews) ? reviews : []) {
    if (!raw) continue;
    const obj = typeof raw.toObject === 'function' ? raw.toObject() : raw;
    const numericRating = Number(obj.rating);
    const rating =
      Number.isFinite(numericRating) && numericRating >= 1 && numericRating <= 5
        ? numericRating
        : 5;
    const star = Math.max(1, Math.min(5, Math.round(rating)));
    ratingBreakdown[star] = (ratingBreakdown[star] || 0) + 1;
    ratingSum += rating;
    totalReviews += 1;

    if (obj.categories && typeof obj.categories === 'object') {
      for (const key of REVIEW_CATEGORY_KEYS) {
        const value = Number(obj.categories[key]);
        if (Number.isFinite(value) && value >= 1 && value <= 5) {
          catSums[key] += value;
          catCounts[key] += 1;
        }
      }
    }
  }

  const categoryAverages = {};
  for (const key of REVIEW_CATEGORY_KEYS) {
    categoryAverages[key] =
      catCounts[key] > 0 ? Math.round((catSums[key] / catCounts[key]) * 10) / 10 : 0;
  }

  return {
    ratingBreakdown,
    categoryAverages,
    averageRating: totalReviews > 0 ? Math.round((ratingSum / totalReviews) * 10) / 10 : 0,
    totalReviews,
  };
}

module.exports = {
  REVIEW_CATEGORY_KEYS,
  aggregateTeacherReviewStats,
};
