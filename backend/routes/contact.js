const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const ContactMessage = require('../models/ContactMessage');
const { protect, authorize } = require('../middleware/auth');
const { logAdminAction } = require('../services/adminAudit');
const { sendEmail, escapeHtml } = require('../services/notificationDispatcher');
const { linkVisitToLead } = require('../services/analyticsIntel');

router.post('/', async (req, res) => {
  try {
    const { name, email, phone, subject, message, visitorId, sessionId } = req.body;
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = String(phone || '').trim();
    const cleanSubject = String(subject || '').trim();
    const cleanMessage = String(message || '').trim();

    if (!cleanName || !cleanEmail || !cleanSubject || !cleanMessage) {
      return res.status(400).json({ error: 'جميع الحقول المطلوبة يجب تعبئتها' });
    }
    if (cleanName.length < 2 || cleanName.length > 100) {
      return res.status(400).json({ error: 'الاسم غير صالح' });
    }
    if (cleanEmail.length > 254 || !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'البريد الإلكتروني غير صالح' });
    }
    if (cleanPhone.length > 32 || cleanSubject.length > 160 || cleanMessage.length > 5000) {
      return res.status(400).json({ error: 'الرسالة تتجاوز الحد المسموح' });
    }

    const msg = await ContactMessage.create({
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      subject: cleanSubject,
      message: cleanMessage,
    });
    try {
      await linkVisitToLead({
        visitorId,
        sessionId,
        leadType: 'contact',
        leadId: msg._id,
        phone: cleanPhone,
        email: cleanEmail,
        name: cleanName,
        req,
      });
    } catch (linkError) {
      console.warn('[analytics] contact identity link failed:', linkError?.message || linkError);
    }

    res.status(201).json({ success: true, message: 'تم إرسال رسالتك بنجاح', id: msg._id });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.get('/', protect, authorize('admin'), async (req, res) => {
  try {
    const { status, q, page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const filter = {};
    if (status && status !== 'all' && ['new', 'read', 'replied', 'closed'].includes(String(status))) {
      filter.status = String(status);
    }
    const cleanSearch = String(q || '').trim().slice(0, 80);
    if (cleanSearch) {
      const escaped = cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escaped, 'i');
      filter.$or = [
        { name: rx },
        { email: rx },
        { phone: rx },
        { subject: rx },
        { message: rx },
      ];
    }
    const skip = (pageNum - 1) * limitNum;
    const canAggregate =
      typeof ContactMessage.aggregate === 'function'
      && (Boolean(mongoose.connection?.db) || ContactMessage.aggregate !== mongoose.Model.aggregate);

    const [messages, total, aggRows] = await Promise.all([
      ContactMessage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      ContactMessage.countDocuments(filter),
      canAggregate
        ? Promise.resolve(
            ContactMessage.aggregate([
              { $group: { _id: '$status', count: { $sum: 1 } } },
            ])
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const summary = { totalAll: 0, new: 0, read: 0, replied: 0, closed: 0 };
    if (Array.isArray(aggRows)) {
      for (const row of aggRows) {
        if (row && row._id in summary) {
          summary[row._id] = Number(row.count || 0);
        }
        summary.totalAll += Number(row?.count || 0);
      }
    } else {
      const list = Array.isArray(messages) ? messages : [];
      summary.totalAll = Number(total || list.length);
      for (const m of list) {
        if (m?.status in summary) summary[m.status] += 1;
      }
    }

    res.json({ messages, summary, pagination: { page: pageNum, limit: limitNum, total } });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.put('/:id/reply', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'معرف الرسالة غير صالح' });
    }
    const { reply, status = 'replied' } = req.body;
    const allowedStatuses = ['new', 'read', 'replied', 'closed'];
    const cleanReply = String(reply || '').trim();
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'حالة الرسالة غير صالحة' });
    }
    if (cleanReply.length > 5000) {
      return res.status(400).json({ error: 'الرد يتجاوز الحد المسموح' });
    }
    const msg = await ContactMessage.findByIdAndUpdate(
      req.params.id,
      { adminReply: cleanReply, status, repliedBy: req.user.id, repliedAt: new Date() },
      { returnDocument: 'after', runValidators: true }
    );
    if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });

    // MSG-01: the reply must actually reach the person who wrote to us. Delivery is
    // attempted for real and the outcome is reported honestly — never "sent" when
    // no transport was available.
    const delivery = { attempted: false, sent: false, provider: 'none' };
    if (msg.email) {
      delivery.attempted = true;
      try {
        const safeSubject = `رد على رسالتك: ${msg.subject}`;
        const html = [
          '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#14181f">',
          `<p>السلام عليكم ${escapeHtml(msg.name || '')}،</p>`,
          '<p>ردّنا على رسالتكم:</p>',
          `<blockquote style="border-inline-start:3px solid #0f3d2e;padding-inline-start:12px;color:#24443a">${escapeHtml(cleanReply).replace(/\r?\n/g, '<br>')}</blockquote>`,
          `<p style="color:#6b7280;font-size:12px">رسالتكم الأصلية: ${escapeHtml(msg.subject)}</p>`,
          '<p>أكاديمية وَحْيٌ وَنَمَاء</p>',
          '</div>',
        ].join('');
        const text = `السلام عليكم ${msg.name || ''},\n\n${cleanReply}\n\n— أكاديمية وَحْيٌ وَنَمَاء`;

        const result = await sendEmail({ to: msg.email, subject: safeSubject, html, text });
        delivery.sent = Boolean(result?.sent);
        delivery.provider = String(result?.provider || 'unknown');
      } catch (mailError) {
        delivery.sent = false;
        delivery.provider = 'error';
        delivery.error = String(mailError?.message || mailError).slice(0, 300);
      }
    }

    const deliveryPatch = {
      replyDeliveryStatus: !delivery.attempted ? 'not_attempted' : (delivery.sent ? 'sent' : 'failed'),
      replyDeliveryProvider: delivery.provider,
      replyDeliveryError: delivery.error || '',
      replyDeliveredAt: delivery.sent ? new Date() : null,
    };
    const updated = await ContactMessage.findByIdAndUpdate(msg._id, deliveryPatch, { returnDocument: 'after' });

    try {
      await logAdminAction({
        req,
        action: 'contact_message.replied',
        entityType: 'contact_message',
        entityId: msg._id,
        reason: cleanReply.slice(0, 180),
        metadata: {
          deliveryStatus: deliveryPatch.replyDeliveryStatus,
          deliveryProvider: delivery.provider,
          emailAttempted: delivery.attempted,
        },
      });
    } catch (auditError) {
      // The reply is already stored; a failed audit must be visible, not silent.
      console.error('[contact] reply audit write failed:', auditError?.message || auditError);
    }

    res.json({ ...(updated || msg).toObject(), delivery });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/:id/status', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'معرف الرسالة غير صالح' });
    }
    const allowedStatuses = ['new', 'read', 'replied', 'closed'];
    if (!allowedStatuses.includes(req.body.status)) {
      return res.status(400).json({ error: 'حالة الرسالة غير صالحة' });
    }
    const msg = await ContactMessage.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { returnDocument: 'after', runValidators: true }
    );
    if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });
    await logAdminAction({
      req,
      action: `contact_message.status.${req.body.status}`,
      entityType: 'contact_message',
      entityId: msg._id,
    }).catch(() => {});
    res.json(msg);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    await ContactMessage.findByIdAndDelete(req.params.id);
    res.json({ message: 'تم الحذف' });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

module.exports = router;
