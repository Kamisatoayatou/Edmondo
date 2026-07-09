/**
 * db.js (MongoDB Version)
 * ============================================================
 * طبقة الحفظ الدائم لبوت الواتساب باستخدام MongoDB و Mongoose.
 * متوافق تماماً مع هيروكو ولن تُفقد البيانات بعد إعادة التشغيل.
 * ============================================================
 */

const mongoose = require('mongoose');

/* ============================================================
   1. إنشاء النماذج (Schemas)
   ============================================================ */
const Profile = mongoose.model('Profile', new mongoose.Schema({ userId: { type: String, unique: true }, data: Object }));
const Counter = mongoose.model('Counter', new mongoose.Schema({ userId: { type: String, unique: true }, data: Object }));
const Activity = mongoose.model('Activity', new mongoose.Schema({ chatId: String, userId: String, count: { type: Number, default: 0 } }));
const Warning = mongoose.model('Warning', new mongoose.Schema({ userId: { type: String, unique: true }, data: Object }));
const AntiLink = mongoose.model('AntiLink', new mongoose.Schema({ chatId: { type: String, unique: true }, enabled: { type: Boolean, default: true } }));
const BadWord = mongoose.model('BadWord', new mongoose.Schema({ chatId: String, word: String }));
const DisabledGroup = mongoose.model('DisabledGroup', new mongoose.Schema({ chatId: { type: String, unique: true } }));
const BotMeta = mongoose.model('BotMeta', new mongoose.Schema({ key: { type: String, unique: true }, value: String }));

/* ============================================================
   2. دوال التحميل: تُستدعى مرة واحدة عند بدء تشغيل البوت (Async)
   ============================================================ */
async function loadAll({ userProfiles, messageCounters, activityStats, warnings, antiLinkSettings, badWordsList, disabledGroups }) {
    console.log('⏳ جاري تحميل البيانات من MongoDB...');

    const [profiles, counters, activities, warns, antiLinks, bWords, dGroups, meta] = await Promise.all([
        Profile.find(), Counter.find(), Activity.find(), Warning.find(),
        AntiLink.find({ enabled: true }), BadWord.find(), DisabledGroup.find(), BotMeta.findOne({ key: 'traceIndex' })
    ]);

    profiles.forEach(p => userProfiles[p.userId] = p.data);
    console.log(`💾 تم تحميل ${profiles.length} بروفايل`);

    counters.forEach(c => messageCounters[c.userId] = c.data);
    console.log(`💾 تم تحميل عدادات الرسائل لـ ${counters.length} عضو`);

    activities.forEach(a => {
        if (!activityStats[a.chatId]) activityStats[a.chatId] = {};
        activityStats[a.chatId][a.userId] = a.count;
    });
    console.log(`💾 تم تحميل إحصائيات النشاط (${activities.length} صف)`);

    warns.forEach(w => warnings[w.userId] = w.data);
    console.log(`💾 تم تحميل التحذيرات لـ ${warns.length} عضو`);

    antiLinks.forEach(al => antiLinkSettings[al.chatId] = true);
    console.log(`💾 تم تحميل إعدادات antilink لـ ${antiLinks.length} جروب`);

    bWords.forEach(bw => {
        if (!badWordsList[bw.chatId]) badWordsList[bw.chatId] = [];
        badWordsList[bw.chatId].push(bw.word);
    });
    console.log(`💾 تم تحميل الكلمات الممنوعة (${bWords.length} كلمة)`);

    dGroups.forEach(dg => disabledGroups[dg.chatId] = true);
    console.log(`💾 تم تحميل الجروبات الموقوفة (${dGroups.length} جروب)`);

    const traceIndex = meta ? parseInt(meta.value, 10) || 0 : 0;
    console.log('✅ تم تحميل كل البيانات المحفوظة بنجاح من MongoDB');
    
    return { traceIndex };
}

/* ============================================================
   3. دوال الحفظ: تُستدعى فور أي تعديل (Fire-and-forget)
   ============================================================ */
function saveProfile(userId, profile) {
    Profile.updateOne({ userId }, { data: profile }, { upsert: true }).catch(console.error);
}

function saveCounters(userId, counters) {
    Counter.updateOne({ userId }, { data: counters }, { upsert: true }).catch(console.error);
}

function saveActivity(chatId, userId, count) {
    Activity.updateOne({ chatId, userId }, { count }, { upsert: true }).catch(console.error);
}

function saveWarnings(userId, warningData) {
    Warning.updateOne({ userId }, { data: warningData }, { upsert: true }).catch(console.error);
}

function setAntiLink(chatId, enabled) {
    if (enabled) AntiLink.updateOne({ chatId }, { enabled: true }, { upsert: true }).catch(console.error);
    else AntiLink.deleteOne({ chatId }).catch(console.error);
}

function addBadWord(chatId, word) {
    BadWord.updateOne({ chatId, word }, { chatId, word }, { upsert: true }).catch(console.error);
}

function removeBadWord(chatId, word) {
    BadWord.deleteOne({ chatId, word }).catch(console.error);
}

function setDisabledGroup(chatId, disabled) {
    if (disabled) DisabledGroup.updateOne({ chatId }, { chatId }, { upsert: true }).catch(console.error);
    else DisabledGroup.deleteOne({ chatId }).catch(console.error);
}

function saveTraceIndex(value) {
    BotMeta.updateOne({ key: 'traceIndex' }, { value: String(value) }, { upsert: true }).catch(console.error);
}

/* ============================================================
   4. حفظ دوري احتياطي (Auto-save) كل فترة زمنية
   ============================================================ */
function startAutoSave(state, intervalMs = 60000) {
    setInterval(() => {
        try {
            saveAllNow(state);
        } catch (e) {
            console.log('⚠️ خطأ أثناء الحفظ الدوري:', e.message);
        }
    }, intervalMs);
    console.log(`💾 تم تفعيل الحفظ التلقائي في MongoDB كل ${intervalMs / 1000} ثانية`);
}

function saveAllNow(state) {
    try {
        const { userProfiles, messageCounters, activityStats, warnings } = state;
        
        for (const userId in userProfiles) saveProfile(userId, userProfiles[userId]);
        for (const userId in messageCounters) saveCounters(userId, messageCounters[userId]);
        for (const chatId in activityStats) {
            for (const userId in activityStats[chatId]) {
                saveActivity(chatId, userId, activityStats[chatId][userId]);
            }
        }
        if (warnings) {
            for (const userId in warnings) saveWarnings(userId, warnings[userId]);
        }
    } catch (e) {
        console.log('⚠️ خطأ أثناء الحفظ النهائي:', e.message);
    }
}

module.exports = {
    loadAll, saveProfile, saveCounters, saveActivity, saveWarnings,
    setAntiLink, addBadWord, removeBadWord, setDisabledGroup, saveTraceIndex,
    startAutoSave, saveAllNow
};