const webpush = require('web-push');

const SUPABASE_URL = 'https://trfuisdwiegeklfsdvfc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_DIjH6l0vetYPFw4lC0tUjA_sSshFoDj';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vapidPub = process.env.VAPID_PUBLIC_KEY;
  const vapidPriv = process.env.VAPID_PRIVATE_KEY;
  const vapidSub = process.env.VAPID_SUBJECT || 'mailto:1228ksh@gmail.com';
  if (!serviceKey || !vapidPub || !vapidPriv) {
    return res.status(503).json({ error: 'Push not configured yet' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    // Verify caller JWT
    const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (!userResp.ok) return res.status(401).json({ error: 'Invalid token' });
    const caller = await userResp.json();

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const authorName = String(body.authorName || '멤버').slice(0, 24);
    const targetTitle = String(body.targetTitle || 'Quiet Log').slice(0, 40);
    const commentText = String(body.commentText || '새 댓글을 남겼어요').slice(0, 80);
    const targetUserId = body.targetUserId ? String(body.targetUserId).trim() : '';
    const isAlert = !!body.isAlert;
    const isMention = !!body.isMention;
    const isNewPost = !!body.isNewPost;
    const isBirthdayMsg = !!body.isBirthdayMsg;
    const isBirthdayReply = !!body.isBirthdayReply; // v199: 생일 축하 DM 1:1 답장
    const hasOtherMention = !!body.hasOtherMention; // v199: 다른 멤버를 @멘션한 댓글 여부
    const isBdayDirect = isBirthdayMsg || isBirthdayReply;
    const bdayToUserId = isBdayDirect ? String(body.toUserId || '').trim() : '';
    if (isBdayDirect && !bdayToUserId) return res.status(400).json({ error: 'Missing toUserId' });
    const excludeUserIds = Array.isArray(body.excludeUserIds)
      ? body.excludeUserIds.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const rawUrl = String(body.url || '/');
    const safeUrl = rawUrl.startsWith('/') ? rawUrl : '/';

    // Birthday DM / Birthday reply: deliver ONLY to the recipient's own devices (never broadcast to other members)
    let filter = isBdayDirect
      ? `enabled=eq.true&user_id=eq.${encodeURIComponent(bdayToUserId)}`
      : targetUserId
      ? `enabled=eq.true&user_id=eq.${encodeURIComponent(targetUserId)}`
      : `enabled=eq.true&user_id=neq.${encodeURIComponent(caller.id)}`;
    if (!isBdayDirect && !targetUserId && excludeUserIds.length) {
      filter += `&user_id=not.in.(${excludeUserIds.map(encodeURIComponent).join(',')})`;
    }

    // Fetch enabled push subscriptions (v197: 3 prefs / v199: + notify_other_mention_comment)
    const subSelect = (cols) => `${SUPABASE_URL}/rest/v1/push_subscriptions?${filter}&select=${cols}`;
    const subHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
    let subsResp = await fetch(subSelect('id,endpoint,p256dh,auth,notify_mention,notify_new_post,notify_comment,notify_other_mention_comment'), { headers: subHeaders });
    if (!subsResp.ok) {
      const errText = await subsResp.text().catch(() => '');
      // Safe fallback: if 15_notify_other_mention_comment.sql / 14_push_prefs.sql has not been applied yet,
      // push must keep working (a missing pref column means ON).
      if (/notify_other_mention_comment|notify_mention|notify_new_post|notify_comment|column|schema cache/i.test(errText)) {
        subsResp = await fetch(subSelect('id,endpoint,p256dh,auth,notify_mention,notify_new_post,notify_comment'), { headers: subHeaders });
        if (!subsResp.ok) {
          const errText2 = await subsResp.text().catch(() => '');
          if (/notify_mention|notify_new_post|notify_comment|column|schema cache/i.test(errText2)) {
            subsResp = await fetch(subSelect('id,endpoint,p256dh,auth'), { headers: subHeaders });
          } else {
            return res.status(500).json({ error: 'Failed to load subscriptions' });
          }
        }
      } else {
        return res.status(500).json({ error: 'Failed to load subscriptions' });
      }
    }
    if (!subsResp.ok) return res.status(500).json({ error: 'Failed to load subscriptions' });
    const allSubs = await subsResp.json();
    if (!Array.isArray(allSubs) || !allSubs.length) return res.status(200).json({ sent: 0 });

    // v197/v199: respect each subscriber's per-category toggle.
    // Alert / birthday DM / birthday reply always send; mention/newPost/comment filter on their own flag.
    // Normal comment: notify_comment must be ON; if the comment @mentions another member (hasOtherMention),
    // the subscriber's '내 멘션이 아닌 댓글 알림' (notify_other_mention_comment) must also be ON.
    const subs = allSubs.filter((s) => {
      if (!s) return false;
      if (isAlert || isBdayDirect) return true;
      if (isMention) return s.notify_mention !== false;
      if (isNewPost) return s.notify_new_post !== false;
      if (s.notify_comment === false) return false;
      if (hasOtherMention && s.notify_other_mention_comment === false) return false;
      return true;
    });
    if (!subs.length) return res.status(200).json({ sent: 0 });

    webpush.setVapidDetails(vapidSub, vapidPub, vapidPriv);
    const sentAt = Date.now();
    const payload = JSON.stringify(isAlert ? {
      title: '⚠️ 관리자 안내',
      body: commentText,
      url: safeUrl,
      sentAt,
    } : isBirthdayMsg ? {
      title: `🎂 ${authorName}님이 생일 축하 메시지를 보냈어요!`,
      body: commentText,
      url: safeUrl,
      sentAt,
    } : isBirthdayReply ? {
      title: `💌 ${authorName}님이 생일 축하에 답장했어요!`,
      body: commentText,
      url: safeUrl,
      sentAt,
    } : isMention ? {
      title: `🔔 ${authorName}님이 언급했어요 · ${targetTitle}`,
      body: commentText,
      url: safeUrl,
      sentAt,
    } : isNewPost ? {
      title: `📝 ${targetTitle}`,
      body: `${authorName}: ${commentText}`,
      url: safeUrl,
      sentAt,
    } : {
      title: `💬 ${targetTitle}`,
      body: `${authorName}: ${commentText}`,
      url: safeUrl,
      sentAt,
    });

    // Expire undelivered pushes after 30 min so offline PCs don't get flooded hours later
    const pushOptions = { TTL: 1800 };

    let sent = 0;
    const staleIds = [];
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          pushOptions
        );
        sent++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          staleIds.push(s.id);
        }
      }
    }));

    if (staleIds.length) {
      await fetch(
        `${SUPABASE_URL}/rest/v1/push_subscriptions?id=in.(${staleIds.map(encodeURIComponent).join(',')})`,
        { method: 'DELETE', headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
      );
    }

    return res.status(200).json({ sent });
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message ? e.message : e) });
  }
};
