'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');

test('TeacherPortfolioItem Wave 1 schema supports article_post, photo_post, collectionName, and up to 4 galleryImages', () => {
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('article_post'));
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('photo_post'));
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('video_recitation'));
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('audio_recitation'));
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('lesson_clip'));
  assert.ok(TeacherPortfolioItem.PORTFOLIO_TYPES.includes('credential_post'));

  const validPhoto = new TeacherPortfolioItem({
    teacher: '507f1f77bcf86cd799439011',
    teacherUser: '507f1f77bcf86cd799439012',
    type: 'photo_post',
    title: 'صور تكريم مسابقة القرآن الكريم',
    collectionName: 'التكريمات والشهادات',
    isEducationalVisualOnly: true,
    galleryImages: [
      { url: 'https://example.com/1.jpg', mime: 'image/jpeg', size: 1200 },
      { url: 'https://example.com/2.jpg', mime: 'image/png', size: 1500 },
    ],
  });
  const err = validPhoto.validateSync();
  assert.equal(err, undefined);
  assert.equal(validPhoto.status, 'pending');

  const tooManyPhotos = new TeacherPortfolioItem({
    teacher: '507f1f77bcf86cd799439011',
    teacherUser: '507f1f77bcf86cd799439012',
    type: 'photo_post',
    title: 'ألبوم صور زائد عن الحد',
    galleryImages: [
      { url: 'https://example.com/1.jpg' },
      { url: 'https://example.com/2.jpg' },
      { url: 'https://example.com/3.jpg' },
      { url: 'https://example.com/4.jpg' },
      { url: 'https://example.com/5.jpg' },
    ],
  });
  const overErr = tooManyPhotos.validateSync();
  assert.ok(overErr?.errors?.galleryImages);
});

test('TeacherPortfolioItem Wave 1 article_post supports long scholarly posts up to 4000 chars and defaults to pending', () => {
  const longBody = 'قاعدة تجويدية مهمة جدًا في أحكام النون الساكنة والتنوين '.repeat(40);
  const article = new TeacherPortfolioItem({
    teacher: '507f1f77bcf86cd799439011',
    teacherUser: '507f1f77bcf86cd799439012',
    type: 'article_post',
    title: 'كيف تضبط الإخفاء الحقيقي بسهولة في 3 دقائق؟',
    description: longBody,
    collectionName: 'دقائق في التجويد',
  });
  const err = article.validateSync();
  assert.equal(err, undefined);
  assert.equal(article.status, 'pending');
  assert.equal(article.collectionName, 'دقائق في التجويد');
});
