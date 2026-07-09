require('dotenv').config();
const mongoose = require('mongoose');
const db = require('./db'); // التأكد من مسار ملف الداتا بيز

// 1. الاتصال بقاعدة البيانات
mongoose.connect(process.env.MONGO_URI, { family: 4 })
  .then(() => console.log('✅ تم الاتصال بقاعدة بيانات MongoDB بنجاح!'))
  .catch(err => console.error('❌ فشل الاتصال بقاعدة البيانات:', err));

// 2. تعديل دالة التشغيل لتكون Async
async function startBot() {
    // حالة البوت (State) اللي بتمررها لملف الداتا بيز
    const state = {
        userProfiles: {}, messageCounters: {}, activityStats: {},
        warnings: {}, antiLinkSettings: {}, badWordsList: {}, disabledGroups: {}
    };

    // ننتظر تحميل البيانات من القاعدة للذاكرة
    await db.loadAll(state);
    
    // تشغيل الحفظ التلقائي كل دقيقة
    db.startAutoSave(state, 60000); 

    // هنا هتحط كود تشغيل الواتساب بتاعك 
    // مثلاً: client.connect() أو startSock() حسب المكتبة اللي بتستخدمها
}

startBot();
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const axios = require('axios'); 
const fs = require('fs'); 
const persistence = require('./db'); // ✅ [تعديل جديد] طبقة الحفظ الدائم SQLite

// ================= ✨ إعداد وتثبيت مكتبة Gemini للـ Node.js =================
// تأكد من تثبيتها في مشروعك عبر الأمر: npm install @google/genai
const { GoogleGenAI } = require('@google/genai'); 

// ⚠️ [تعديل هيروكو] المفتاح بقى بياخده من متغير بيئة (Config Var) بدل ما يكون مكتوب في الكود
// نفّذ: heroku config:set GOOGLE_API_KEY=xxxxxxxx
const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;
if (!GOOGLE_API_KEY) {
    console.log('⚠️ تحذير: لم يتم ضبط GOOGLE_API_KEY كمتغير بيئة! أمر !ai لن يعمل.');
}
const ai = new GoogleGenAI({ apiKey: GOOGLE_API_KEY });
// ===========================================================================

// ================= 🖼️ إعداد مكتبة Canvas لتصميم صورة الترحيب المرئية (!welcome) =================
// تأكد من تثبيتها في مشروعك عبر الأمر: npm install canvas
// ملاحظة: هذه المكتبة تحتاج مكتبات نظام إضافية (Cairo/Pango) على السيرفر لتعمل بشكل صحيح
// على هيروكو: تم إضافتها عبر Aptfile + heroku-community/apt buildpack (راجع DEPLOY.md)
const { createCanvas, loadImage } = require('canvas');
// ===========================================================================

const pendingAll = {};
const warnings = {};
const activityStats = {};
const antiLinkSettings = {};
const xoGames = {};
const badWordsList = {};
const disabledGroups = {};
const pptGames = {}; // لتخزين ألعاب حجرة ورقة مقص الجديدة
const scrambleGames = {}; // لتخزين ألعاب ترتيب الكلمات !scramble النشطة

/* ===== 🪪 نظام البروفايل (البطاقة التعريفية) ===== */
// بيانات كل عضو: الجنس، السن، اللقب، قائمة الألعاب (يحددها المالك يدوياً عبر !set)
const userProfiles = {}; // { userId: { gender, age, nickname, games } }
// عدادات الرسائل: يومي / أسبوعي / شهري (يتصفر الشهري تلقائياً كل شهر)
const messageCounters = {}; // { userId: { daily, weekly, monthly, lastDay, lastWeek, lastMonth } }

// كلمات لعبة !scramble (يمكن إضافة/تعديل كلمات هنا في أي وقت)
const SCRAMBLE_WORDS = [
    "مبرمج", "حاسوب", "تفاحة", "سيارة", "مدرسة", "كرة", "قمر", "شمس",
    "بحر", "جبل", "نجمة", "وردة", "كتاب", "قلم", "باب", "شجرة", "طائرة",
    "مستشفى", "مطبخ", "حديقة", "مكتبة", "هاتف", "ساعة", "مفتاح", "مرآة",
    "سلحفاة", "فراشة", "أسد", "نمر", "فيل", "قطار"
];

// دالة تبعثر حروف كلمة معينة وتتأكد إنها مختلفة عن الأصل
function shuffleWordLetters(word) {
    const original = word.split("").join(" ");
    let shuffled = original;
    const letters = word.split("");
    let attempts = 0;
    while (shuffled === original && attempts < 20) {
        for (let i = letters.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [letters[i], letters[j]] = [letters[j], letters[i]];
        }
        shuffled = letters.join(" ");
        attempts++;
    }
    return shuffled;
}

const OWNER = "212532732153900@lid"; // آيدي المالك الرسمي
const ADMINS = [
  "153189202550975@lid"
];

// مؤشر تتبع الجمل الحالي للعبة !trace لمنع التكرار نهائياً
let traceIndex = 0;

// مصفوفة الـ 100 جملة للعبة !trace الصافية (جاهزة لتعديل الجمل في أي وقت)
const TRACE_PHRASES = [
    "القمر يمشي خلف القطار في الليل", "شجرة الخوخ خلف خشبة المسرح القديم", "لفل اب سريع بسرعة الصاروخ الخارق",
    "يوسف العم عمك وتاج راسك دائما", "غسالة النوايا البيضاء تغسل القلوب النظيفة", "صائد النساء العجوز يشرب القهوة في المقهى",
    "البوت شغال طلقة بسرعة النينجا المحترف", "خمس دقائق واكون عندك في الثلاجة الكبيرة", "صياد الحشرات الدولي يطارد البعوض المزعج",
    "المبرمج الذكي يحل المشاكل المعقدة في ثواني", "الذهب يلمع تحت أشعة الشمس الذهبية", "سفينة البحار تبحر في المحيط الهادي العميق",
    "طائر الصقر يحلق عاليا فوق قمم الجبال", "الأسد الشجاع يحمي عرينه في الغابة الواسعة", "كوب الشاي الساخن يعدل المزاج في الصباح",
    "السيارة السريعة تنطلق في حلبة السباق العالمية", "النجم الساطع يضيء السماء المظلمة الليلة", "الطفل الصغير يضحك ببراءة وسعادة غامرة",
    "شلال المياه المتدفق يصدر صوتا رائعا وعذبا", "الرجل الحكيم ينصح الشباب بالصبر والعمل المستمر", "العلم نور يضيء عقول البشرية جمعاء",
    "القناص المحترف يصيب الهدف من مسافة بعيدة", "لاعب التنس الماهر يحقق الفوز في المباراة", "الفنان المبدع يرسم لوحة فنية ساحرة للعيون",
    "المهندس العبقري يخطط لبناء ناطحة سحاب عملاقة", "المعلم المخلص يشرح الدرس بوضوح تام للجميع", "الطبيب البارع ينقذ حياة المريض بفضل الله",
    "المزارع النشيط يجني ثمار تعبه في الحقل", "الحوت الأزرق الضخم يسبح في أعماق البحار", "الخيل العربي الأصيل يركض بسرعة الريح في الصحراء",
    "الحارس اليقظ يحمي بوابة القصر طوال الليل", "الفيل الصغير يلعب بالمياه مع عائلته ببهجة", "الثعلب الماكر يختبئ بين الأشجار الكثيفة في الغابة",
    "الغزال السريع يقفز فوق الحواجز بخفة ورشاقة", "الصياد الصبور ينتظر السمكة تحت المطر الغزير", "الخبز الساخن يخرج من الفرن برائحة شهية",
    "المطر الخفيف ينعش الزهور في الحديقة العامة", "الطيار الماهر يقود الطائرة بأمان وسط العواصف", "المترجم الفوري ينقل الكلمات بدقة بين اللغات",
    "المحامي الذكي يكسب القضية الصعبة في المحكمة", "المصور المحترف يلتقط لقطة نادرة لبرق السماء", "العازف الموهوب يعزف لحنا عذبا على البيانو",
    "المخرج العبقري يصنع فيلما سينمائيا يبهر العالم", "الكاتب المبدع يؤلف رواية مشوقة تأسر القراء", "المحلل المالي يقدم استشارات اقتصادية ناجحة للشركات",
    "الباحث العلمي يكتشف علاجا جديدا في المختبر", "الشرطي الشجاع يقبض على اللص في المطاردة", "السباح السريع يحطم الرقم القياسي في البطولة",
    "المصمم المحترف يبتكر واجهة مستخدم سهلة وجذابة", "الخياط الماهر يفصل ثوبا فخما للمناسبة السعيدة", "الوسيط العقاري يجد الشقة المناسبة للزبائن فورا",
    "رائد الفضاء يستكشف النجوم البعيدة في المجرة", "عالم الآثار يكتشف مقبرة فرعونية مليئة بالكنوز", "سائق الحافلة يقود بهدوء في شوارع المدينة",
    "بائع العصير الطبيعي يخلط الفواكه الطازجة باحتراف", "منظم الحفلات يجهز القاعة بتنسيق رائع وجميل", "خبير الأمن السيبراني يحمي الخادم من الاختراق",
    "مهندس الديكور يختار ألوانا متناسقة للمنزل الحديث", "أخصائي التغذية ينصح بتناول الطعام الصحي المفيد", "مدير الشركة يوزع المهام على الموظفين بذكاء",
    "فنان النحت يصنع تمثالا رائعا من الرخام", "أمين المكتبة يحافظ على ترتيب الكتب القيّمة", "مستشار الاستثمار يضع خطة مالية ناجحة للمستقبل",
    "الطفل يلون اللوحة بألوان زاهية وجميلة جدا", "السياح يتأملون جمال شروق الشمس فوق الأهرامات", "الرياضي يجري في المضمار بلياقة بدنية عالية",
    "صانع الحلوى يزين الكعكة بالكريمة والشوكولاتة اللذيذة", "المستكشف يسير في غابات الأمازون الكثيفة والغامضة", "الجد الودود يحكي قصة مشوقة للأحفاد مساء",
    "العمال ينظفون الشارع بهمة ونشاط قبل الشروق", "المطر يتساقط بغزارة على النوافذ الزجاجية الليلة", "صوت العصافير يغرد بلحن جميل فوق الأشجار",
    "النسيم البارد يعيد الحيوية للجسد بعد التعب", "القهوة التركية برغوة فخمة تعدل المزاج تماما", "اللاعب يسجل هدفا حاسما في الدقيقة الأخيرة",
    "الجميع يصفق بحرارة بعد انتهاء العرض المسرحي", "المغامر يقفز بالمظلة من الطائرة بثقة عالية", "البحر يبدو هادئا وجميلا تحت ضوء القمر",
    "القطة الأليفة تنام بهدوء على الأريكة الدافئة", "الحصان القوي يتخطى الحواجز الخشبية في السباق", "المعلم يبتسم للطلاب ويشجعهم على التفوق دائما",
    "النجار يصنع خزانة ملابس متينة من خشب الزان", "المطافي تخمد الحريق بسرعة وكفاءة عالية جدا", "الحطاب يجمع الخشب الجاف لشتاء قارس البرودة",
    "المصور يلتقط صورة جماعية فخمة لكل المشرفين", "البوت يستجيب لكل الأوامر بسرعة البرق الخاطف", "الشات يتحرك بسرعة بسبب تفاعل الأعضاء الحماسي",
    "الفريق يحقق المركز الأول ويستلم كأس البطولة الفخم", "المشرف يرحب بالمرسلين الجدد بكل طيب واحترام", "المالك يتابع سير العمل في البوت بدقة وتفاني",
    "البرمجة عالم ممتع مليء بالتحديات والأفكار الذكية", "التطوير المستمر يضمن بقاء البوت في القمة دائما", "تحدي السرعة يصنع الحماس ويثير روح المنافسة",
    "الأصابع السريعة تكتب النصوص بدقة وبدون أخطاء", "الجميع يتنافس للفوز باللقب والكوينز الفخرية الليلة", "انتهت قائمة المئة جملة بنجاح وتفوق باهر"
];

// قائمة الـ 99 وظيفة لأمر !job
const JOBS_LIST = [
    "🥼 طبيب جراحة عامة ينسى الشاش والضمادات 🩺", "📐 مهندس معماري غارق في الديون والخرسانة 🏗️",
    "💻 مطور برمجيات / مبرمج يعيش على الـ Coffee والكراش ☕", "⚖️ محامي جنائي يدافع عن الأبرياء والمجرمين بالصدفة 💼",
    "📊 محاسب قانوني يختفي دائمًا وقت جرد الميزانية 💸", "✈️ طيار مدني يضيع مسار الرحلة لتأمل السحاب ☁️",
    "💊 صيدلاني يصرف علاج الصداع بدلاً من المغص لجمال خطه 🧪", "👨‍⚖️ قاضٍ في محكمة الاستئناف يحكم بالعدل ونعاس العصر 🏛️",
    "👮‍♂️ ضابط شرطة سري يكشف المتسللين في المجموعات 🚨", "👨‍🏫 مدرس لغة إنجليزية يجلد الطلاب بالـ Grammar 📚",
    "🗺️ مرشد سياحي يضيع الفوج السياحي في شوارع الحارة 🚌", "🛋️ مصمم ديكور داخلي يضع الأريكة في منتصف المطبخ 🎨",
    "📢 أخصائي تسويق رقمي يقنعك بشراء هواء معبأ 📈", "🦷 طبيب أسنان يستمتع بآلام وصراخ البشر 🪚",
    "📉 محلل بيانات يفسر سبب قلة تفاعل أعضاء الجروب 📊", "🧠 أخصائي علم نفس يحتاج أخصائي نفسي فوراً 🩺",
    "🎨 مصمم جرافيك يكره الـ Feedback وكلمة (عدلها بس) 💻", "🚢 قبطان بحري يتحدى أمواج البحر ومشاكل الحياة 🌊",
    "🌌 عالم فلك وفضاء يبحث عن كوكب يخلو من البشر 🚀", "💰 مستشار مالي واستثماري يعطيك خطة للملايين وهو مفلس 💳",
    "🧪 باحث علمي في المختبرات يحاول استنساخ طاقة التفاعل 🧬", "📜 مؤرخ وباحث تاريخي يعرف ماضيك الأسود بدقة 🔍",
    "🎬 مخرج سينمائي يصنع من حياتك اليومية فيلم درامي دراوايز 🎥", "📝 كاتب ومؤلف روايات حزينة يمر بمراهقة متأخرة 📖",
    "🌐 مهندس شبكات واتصالات يقطع الإنترنت عن المزعجين 🔌", "🩺 خبير أدلة جنائية (طبيب شرعي) يحلل سبب موت الشات 🔬",
    "🍏 أخصائي تغذية علاجية يمنعك من الأكل وهو يطلب دبل برجر 🍔", "👥 مدير موارد بشرية (HR) يرفضك قبل المقابلة بروح رياضية 💼",
    "💼 مندوب مبيعات يقنعك بشراء منتج منتهي الصلاحية 🛍️", "🤝 خبير علاقات عامة يسلك لكل الأطراف ليعيش بسلام ✨",
    "📸 مصور فوتوغرافي محترف يغلق عين ويفتح عين ليصيدك 🎞️", "♿ أخصائي علاج طبيعي يفكك عظامك لإعادة ترتيبها 🦴",
    "🏺 عالم آثار ونقوش قديمة يبحث عن أصل كلمة (تم) في التاريخ 🔍", "🩻 فني أشعة وتحاليل طبية يرى عظامك الداخلية بوضوح 🧪",
    "🌱 مهندس زراعي يحاول زراعة بذور الأمل والنوايا البيضاء 🌾", "📋 مدير مشاريع يوزع المهام على الجميع وينام فجراً ⏱️",
    "🧵 مصمم أزياء يفصل ملابس غريبة ويسميها موضة عالمية ✂️", "🏢 وسيط عقاري يبيعك شقة في الهواء ويقنعك بالإطلالة 🔑",
    "🎬 رسام رسوم متحركة (Animator) يعطي الحياة للجماد بالرسم ✍️", "🛡️ خبير أمن سيبراني يخترق حسابات من يسحب عليه 🔒",
    "⛽ مهندس بترول وتعدين يحفر in باطن الأرض باحثاً عن الذهب ⛏️", "🌦️ خبير أرصاد جوية يتوقع المطر فيأتي جفاف حارق ☀️",
    "🐾 طبيب بيطري يعالج الحيوانات الأليفة من نكران الجميل 🐱", "⚙️ مهندس ميكانيكا سيارات يفك المحرك ويتبقى معه قطع زائدة 🚗",
    "🎨 فنان تشكيلي ونحات يصنع تماثيل لا يفهمها إلا هو 🖼️", "📚 أمين مكتبة عامة يهدد بالقتل لو سمع صوت همس 🤫",
    "☀️ خبير طاقة متجددة يستمد طاقته من شحن الهواتف 🔋", "🤖 مهندس ذكاء اصطناعي يصنع روبوت أذكى منه شخصياً 🧠",
    "🗣️ مترجم وثائق فوري يترجم الطلاسم والجمل المعقدة 🔤", "🌍 باحث في علوم البيئة يحذر من انقراض المتفاعلين في الشات 🌿",
    "👨‍صائد النساء (النسخة الطريفة): الشخص الذي يجلس في المقاهي لمغازلة السيدات الطاعنات في السن لمنحهن شعوراً بالشباب 🏹",
    "🍿 مكتشف الذرة (نسخة السهرات): الصديق الذي يتطوع بتقشير المكسرات وتقديم اللب جاهزاً للبقية دون قشر",
    "👜 مهندس تفكيك العقد المستعصية: العبقري المتخصص في فتح أكياس الطعام المربوطة بعقدة عمياء دون تمزيق الكيس",
    "🌙 مخرج سيناريوهات ما قبل النوم: الذي يساعدك الفجر على تأليف ردود فتاكة وخناقات وهمية لتنتصر فيها على أشخاص ظلموك قبل سنوات",
    "🚌 مفسر نظرات السائقين: الذي يحلل لك نظرات سائق الحافلة ليعرف هل ينوي إرجاع بقية نقودك أم أنه يتجاهلك",
    "🚪 مستشار الهروب من المناسبات: خبير يفبرك لك عذراً اجتماعياً قوياً يجعل صاحب الدعوة نفسه يعتذر منك في النهاية",
    "🥩 حارس قطعة اللحم المفضلة: الشخص الذي يحمي قطعتك المفضلة من الطعام ويبعد عنها عيون الأقارب في العزائم العائلية",
    "❄️ مذيع رحلة الثلاجة الليلية: الصديق الذي يراقبك بملل وأنت تفتح الثلاجة فجراً وتحدق في ضوئها لدقائق دون العثور على شيء لتأكله",
    "🥛 محامي الدفاع عن الأواني المكسورة: الذي يقنع والدتك في المنزل بأن الكوب انكسر بسبب قانون الجاذبية وليس بسبب إهمالك",
    "⏰ منبه \"كفى تصفحاً واذهب للنوم\": الشخص الذي يسحب منك الهاتف بقوة عندما تقترب الساعة من الرابعة فجراً",
    "🍹 مفتش جودة العصائر الطبيعية: الذي يراقب الخلاط في المحل ليتأكد أن الفاكهة طبيعية وليست مجرد نكهات وألوان صناعية",
    "💔 مستشار الرد على الحبيب السابق (The Ex): بليغ يكتب لك ردوداً تجعلك تبدو غير مهتم، هادئاً، وناجحاً في حياتك بدونه",
    "🦟 صائد البعوض السحري: المتخصص في تتبع البعوضة التي تبدأ بالصوت المزعج بجانب أذنك فور إطفاء الأنوار مباشرة",
    "🍲 أخصائي قلب الأواني: الشخص المسؤول عن قلب طناجر الطعام (مثل المقلوبة أو المحشي) في الصينية الكبيرة باحترافية دون أن يتخرب شكلها",
    "📞 مترجم جملة \"خمس دقائق وأكون عندك\": الذي يتصل بصديقك المتأخر ليحدد هل هو يرتدي ملابسه فعلاً أم أنه استيقظ للتو من النوم",
    "🎮 منظم ألعاب الفيديو (PlayStation): المسؤول عن إبعاد الشخص الذي يختار أقوى فريق في اللعبة ويرفض ترك دور التحكم لغيره",
    "⏩ خبير زر التخطي (Skip) في يوتيوب: شخص يضع إصبعه على الشاشة مترقباً انتهاء الثواني الخمس للإعلان وكأنه يفكك قنبلة موقوتة",
    "🧐 محلل المنشورات الغامضة: الذي يقرأ تدوينات \"التلميح\" على وسائل التواصل الاجتماعي ويخبرك بدقة من هو الشخص المقصود وما المشكلة",
    "💨 حارس المروحة أو التكييف: الشخص الأنانى الذي يوجه هواء التبريد نحو مقعده فقط ويمنعه عن بقية الجالسين",
    "🧾 أخصائي المواساة بعد صدمة السعر: الذي يمسك بيدك ويخرجك من المتجر بهدوء بعد رؤية سعر المنتج قبل الخصم، حفاظاً على كرامتك",
    "🛍️ مستشار التسوق الإلكتروني: الذي يلقي نظرة على الصور ويحذرك بأن هذا القياس سيبدو واسعاً جداً أو ضيقاً كملابس منزلية",
    "📉 مخطط تقشف الباقة (الإنترنت): الذي يضع لك خطة طوارئ تمنعك من فتح أي مقطع فيديو حتى نهاية الشهر بسبب قرب انتهاء البيانات",
    "🗣️ مصحح نطق الوجبات الفاخرة: الصديق الذي يهمس لك بالنطق الصحيح للطبق في المطاعم العالمية حتى لا تقع في موقف محرج أمام النادل",
    "☕ مفتش رغوة القهوة (الوش): الذي يتأكد أن الرغوة على فنجان القهوة صنعت باحترافية وليست مجرد فقاعات هواء سريعة الزوال",
    "📴 مستشار إنهاء المكالمات المملة: الشخص الذي يتدخل أو يتصل بك برنة وهمية لإنقاذك عندما تجلس مع شخص كثير الكلام",
    "🧳 مهندس ترتيب الحقائب في السفر: العبقري الذي يستطيع إدخال 7 حقائب وصناديق ضخمة في صندوق السيارة الصغير بطريقة سحرية",
    "👹 موزع نظرات الرعب للأطفال: الشخص المتخصص في إخافة الأطفال المزعجين والمشاغبين في وسائل النقل العامة بنظرة عين واحدة",
    "🎬 خبير اختيار \"فيلم السهرة أثناء الأكل\": المسؤول عن اختيار العرض المناسب قبل أن يبرد الطعام تماماً وأنت تبحث",
    "🍹 منقذ الهواتف من السوائل في الحفلات: الشخص سريع البديهة الذي يمنع سقوط العصائر والمشروبات على هاتفك أو ملابسك في المناسبات",
    "🥛 متذوق الشاي بالحليب: وظيفته ضبط النسبة بدقة لئلا تطغى كمية الحليب ويتحول المشروب إلى طعام أطفال",
    "🐱 مدرب الحيوانات الأليفة على عدم التجاهل: متخصص يحاول إقناع قطتك بالنظر إليك عندما تناديها بدلاً من التظاهر بأنها لا تسمعك",
    "📺 حارس جهاز التحكم (الريموت): المسؤول عن منع اختفاء جهاز تحكم التلفاز بين وسائد الأريكة",
    "📱 ملمع الشاشات المحترف: الذي لا يتحمل رؤية بصمات الأصابع على شاشة الهاتف أو التلفاز ويقوم بتنظيفها فوراً",
    "🔋 مدير أمن شاحن الهواتف: الشخص الذي يحمي شاحنك الخاص من السرقة أو الاستعارة \"الأبدية\" في التجمعات العائلية",
    "💤 مقيّم جودة الأسرّة والوسائد: الشخص الذي ينام لـ 12 ساعة متواصلة ليقدم تقريراً حول مدى راحة السرير",
    "🚪 منظم الفوضى خلف الأبواب: الذي يرتب الأشياء المعلقة خلف الباب بطريقة تسمح بفتح الباب وإغلاقه بشكل طبيعي",
    "👍 داعم المعنويات الرقمي: الصديق المخصص لوضع إعجابات وتعليقات فورية على منشورات أصدقائه المحبطين لرفع معنوياتهم",
    "🧦 مكتشف فرد الشرابات الضائعة: الباحث التاريخي الذي يجد فردة الجورب الثانية التي تبتلعها الغسالة دائماً",
    "👕 منسق خزانة الملابس حسب الألوان: الذي يرتب الملابس بناءً على درجات الألوان بدلاً من نوع اللباس",
    "👗 مستشار \"ماذا سأرتدي اليوم؟\": مخصص للأشخاص الذين يملكون خزانة مليئة بالملابس ويشتكون دائماً \"ليس لدي ما أرتديه\"",
    "🍚 معد حبات الأرز في الوجبات الجاهزة: للتأكد من أن المطعم لم يقلل الكمية مقارنة بالسعر",
    "💅 مراقب جفاف طلاء الأظافر: الذي يمنع الفتيات من لمس أي شيء لمدة ربع ساعة حتى لا يفسد الطلاء",
    "🐟 مسلي الأسماك في الحوض: الشخص الذي يتحدث مع الأسماك المنزلية حتى لا تشعر بالملل من السباحة في نفس المكان",
    "🎁 خبير تغليف هدايا اللحظة الأخيرة: المحترف الذي يستطيع تغليف هدية بشكل مقبول باستخدام ورق صحيفة أو كيس متاح في المنزل",
    "📅 كاتب قائمة \"المهام التي لن أنفذها غداً\": الذي يكتب جدول أعمال يومي طويل مع ضمان كامل بأنه سيتجاهله ويسهر طوال الليل",
    "🦵 أخصائي \"هز الأرجل\" من التوتر: الشخص الذي يحرك قدمه بسرعة مفرطة أثناء الاختبارات أو مقابلات العمل ويهز الطاولة معها",
    "🤕 منقذ الهاتف من السقوط على الوجه: المتخصص في مسك الهاتف قبل أن يسقط على وجهك مباشرة وأنت تتصفحه مستلقياً على ظهرك",
    "🧂 مفتش الملح في الطعام: الشخص الذي يتذوق أول قضمية من الأكل ليصدر حكمه التاريخي: \"يحتاج إلى رشة ملح إضافية\"",
    "🎧 منسق قائمة الأغاني والموسيقى للمشي: الشخص الذي يختار بدقة اللحن المتوافق مع سرعة خطواتك ومزاجك الشخصي أثناء السير"
];

// وقت بدء تشغيل البوت (يُستخدم في !restart لحساب مدة التشغيل)
const botStartTime = Date.now();

// فلاج لضمان عرض الباركود مرة واحدة بس في التريمنال
let qrShown = false;

function getUserId(msg) {
  return msg.author || msg.from;
}

function isOwner(msg) {
  return getUserId(msg) === OWNER;
}

function isAdmin(msg) {
  return ADMINS.includes(getUserId(msg)) || isOwner(msg);
}

/* =====================
    الترحيب / الوداع
===================== */

const WELCOME_CAPTION_TEMPLATE = (memberId, chatName) =>
`✨ *أهلاً بك يا @${memberId.split("@")[0]}* ✨

"مرحبًا بك…

كأنّ بابًا صغيرًا قد انفتح في هذا المكان, ودخل معه نسيم خفيف يغيّر شيئًا في جوّ الغرفة دون أن نشعر.
وصولك إلى مجموعتنا ليس مهجرد انضمام جديد، بل إضافة روح تحمل معها حضورًا مختلفًا."

🔖 *اسم الجروب:* ${chatName}`;

// ================= 🖼️ توليد صورة ترحيب مرئية (صورة بروفايل العضو + اسمه داخل إطار فخم) =================
async function generateWelcomeImage(memberId, displayName, chatName) {
    const width = 800;
    const height = 450;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // خلفية متدرجة أنيقة
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#1f1c2c');
    gradient.addColorStop(1, '#928dab');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // إطار ذهبي فخم حول اللوحة بالكامل
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 10;
    ctx.strokeRect(15, 15, width - 30, height - 30);

    // محاولة تحميل صورة البروفايل الخاصة بالعضو الجديد
    const avatarSize = 180;
    const avatarX = width / 2 - avatarSize / 2;
    const avatarY = 55;
    let avatarImage = null;

    try {
        const picUrl = await client.getProfilePicUrl(memberId);
        if (picUrl) {
            const response = await axios.get(picUrl, { responseType: 'arraybuffer' });
            avatarImage = await loadImage(Buffer.from(response.data));
        }
    } catch (e) {}

    // رسم الصورة الشخصية بشكل دائري (أو دائرة رمادية بديلة إن لم تتوفر الصورة)
    ctx.save();
    ctx.beginPath();
    ctx.arc(width / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.clip();

    if (avatarImage) {
        ctx.drawImage(avatarImage, avatarX, avatarY, avatarSize, avatarSize);
    } else {
        ctx.fillStyle = '#4b4b4b';
        ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
    }
    ctx.restore();

    // إطار ذهبي حول الصورة الدائرية
    ctx.beginPath();
    ctx.arc(width / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2, true);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#d4af37';
    ctx.stroke();

    // عبارة الترحيب
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Sans';
    ctx.fillText('أهلاً بك بيننا', width / 2, avatarY + avatarSize + 65);

    // اسم العضو الجديد
    ctx.fillStyle = '#d4af37';
    ctx.font = 'bold 32px Sans';
    ctx.fillText(displayName, width / 2, avatarY + avatarSize + 115);

    // اسم الجروب أسفل الصورة
    ctx.fillStyle = '#cccccc';
    ctx.font = '22px Sans';
    ctx.fillText(chatName, width / 2, height - 35);

    return canvas.toBuffer('image/png');
}

async function sendFastWelcome(chat, memberId) {
    // جلب الاسم المستعار للعضو الجديد إن وجد، وإلا استخدام رقمه
    let displayName = memberId.split("@")[0];
    try {
        const contact = await client.getContactById(memberId);
        if (contact && contact.pushname) displayName = contact.pushname;
    } catch (e) {}

    const caption = WELCOME_CAPTION_TEMPLATE(memberId, chat.name);

    try {
        const imageBuffer = await generateWelcomeImage(memberId, displayName, chat.name);
        const media = new MessageMedia('image/png', imageBuffer.toString('base64'), 'welcome.png');
        await chat.sendMessage(media, { caption, mentions: [memberId] });
    } catch (err) {
        // في حال فشل توليد الصورة المرئية لأي سبب (مكتبة ناقصة، خطأ شبكة...)، نرجع للترحيب النصي كحل احتياطي
        await chat.sendMessage(caption, { mentions: [memberId] });
    }
}

/* ===== 🪪 دوال نظام البروفايل والعدادات ===== */

// إرجاع مفتاح الأسبوع الحالي (سنة + رقم أسبوع) لضبط عداد !top الأسبوعي
function getWeekKey(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${weekNo}`;
}

// تحديث عدادات الرسائل اليومية/الأسبوعية/الشهرية للعضو (يصفر تلقائياً عند تغيّر اليوم/الأسبوع/الشهر)
function updateMessageCounters(userId) {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthStr = now.toISOString().slice(0, 7);
    const weekStr = getWeekKey(now);

    if (!messageCounters[userId]) {
        messageCounters[userId] = { daily: 0, weekly: 0, monthly: 0, lastDay: todayStr, lastWeek: weekStr, lastMonth: monthStr };
    }
    const c = messageCounters[userId];
    if (c.lastDay !== todayStr) { c.daily = 0; c.lastDay = todayStr; }
    if (c.lastWeek !== weekStr) { c.weekly = 0; c.lastWeek = weekStr; }
    if (c.lastMonth !== monthStr) { c.monthly = 0; c.lastMonth = monthStr; }

    c.daily++;
    c.weekly++;
    c.monthly++;
    persistence.saveCounters(userId, c); // ✅ [تعديل جديد] حفظ فوري لعدادات الرسائل
}

// إرجاع عدادات العضو مع ضمان تحديثها أولاً (بدون زيادة) قبل عرضها في البروفايل
function getCounters(userId) {
    if (!messageCounters[userId]) {
        const now = new Date();
        messageCounters[userId] = {
            daily: 0, weekly: 0, monthly: 0,
            lastDay: now.toISOString().slice(0, 10),
            lastWeek: getWeekKey(now),
            lastMonth: now.toISOString().slice(0, 7)
        };
    }
    const c = messageCounters[userId];
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthStr = now.toISOString().slice(0, 7);
    const weekStr = getWeekKey(now);
    if (c.lastDay !== todayStr) { c.daily = 0; c.lastDay = todayStr; }
    if (c.lastWeek !== weekStr) { c.weekly = 0; c.lastWeek = weekStr; }
    if (c.lastMonth !== monthStr) { c.monthly = 0; c.lastMonth = monthStr; }
    return c;
}

// إرجاع بيانات بروفايل العضو (وإنشاء بيانات افتراضية إن لم توجد)
function getProfile(userId) {
    if (!userProfiles[userId]) {
        userProfiles[userId] = { gender: "غير محدد", age: "غير محدد", nickname: "بدون لقب", birthday: "غير محدد", games: [] };
    }
    // حماية إضافية لو كانت البيانات القديمة مخزنة كنص بدل مصفوفة
    if (!Array.isArray(userProfiles[userId].games)) userProfiles[userId].games = [];
    if (!userProfiles[userId].birthday) userProfiles[userId].birthday = "غير محدد";
    return userProfiles[userId];
}

// تحديد الألعاب النشطة حالياً للعضو (يفحص كل أنظمة الألعاب في البوت لحظياً)
function getActiveGamesForUser(userId, chatId) {
    const active = [];

    if (xoGames[chatId] && (xoGames[chatId].playerX === userId || xoGames[chatId].playerO === userId)) {
        active.push("XO ❎🅾️");
    }
    if (pptGames[chatId] && (pptGames[chatId].p1 === userId || pptGames[chatId].p2 === userId)) {
        active.push("حجرة ورقة مقص ✂️");
    }
    if (scrambleGames[chatId]) {
        active.push("ترتيب الكلمات 🔤");
    }
    if (global.traceGames && global.traceGames[chatId]) {
        active.push("البصمة البرمجية ⚔️");
    }
    if (global.guessGames && global.guessGames[chatId] && global.guessGames[chatId].starter === userId) {
        active.push("لعبة التخمين 🎯");
    }
    if (global.suspectGames && global.suspectGames[chatId]) {
        active.push("التحقيق الجنائي 🕵️‍♂️");
    }

    return active.length > 0 ? active : ["لا يوجد ألعاب نشطة حالياً"];
}

/* ========================================================
   2. إعداد وتشغيل البوت (تحديث تلقائي وربط بدون باركود مكرر)
======================================================== */
const client = new Client({
    authStrategy: new LocalAuth(), // سيقوم تلقائياً بإنشاء مجلد الجلسة الأصلي والحفاظ عليه
    // ⚠️ [تعديل هيروكو] ملحوظة: مجلد الجلسة ده على هيروكو مؤقت (ephemeral) وهيتمسح مع أي
    // إعادة تشغيل للـ dyno. راجع DEPLOY.md لشرح الحل الدائم (RemoteAuth + MongoDB).
    puppeteer: {
        headless: true, 
        handleSIGINT: false,
        // ⚠️ [تعديل هيروكو] بيقرأ مسار الـ Chromium اللي بيثبته puppeteer-heroku-buildpack تلقائياً
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: [
            '--no-sandbox', 
            '--disable-setuid-sandbox',
            '--unhandled-rejections=strict',
            '--disable-dns-over-https',      
            '--disable-gpu',                
            '--disable-dev-shm-usage',       
            '--disable-extensions',          
            '--proxy-server="direct://"',    
            '--proxy-bypass-list=*'
        ]
    }
});

// ================= 🛡️ حماية السيرفر العامة من الانهيار =================
process.on('uncaughtException', err => console.log('💀 خطأ غير متوقع uncaughtException:', err));
process.on('unhandledRejection', err => console.log('💀 وعد مرفوض غير معالج unhandledRejection:', err));

client.on("group_add", async n => {
  const chat = await n.getChat();
  const botId = client.info.wid._serialized;
  for (const m of n.recipientIds || []) {
    if (m !== botId) await sendFastWelcome(chat, m);
  }
});

client.on("group_join", async n => {
  const chat = await n.getChat();
  const botId = client.info.wid._serialized;
  for (const m of n.recipientIds || []) {
    if (m !== botId) await sendFastWelcome(chat, m);
  }
});

client.on("group_leave", async n => {
  const chat = await n.getChat();
  for (const m of n.recipientIds || []) {
    if (m === client.info.wid._serialized) continue;
    await chat.sendMessage(
`👋 *وداعاً...* @${m.split("@")[0]}
"شكرًا لمرورك بيننا… فقد كان جميلاً بما يكفي ليُذكَر."`,
       { mentions: [m] }
    );
  }
});

client.on('qr', (qr) => {
    if (qrShown) return; // منع تكرار عرض الباركود في التريمنال بعد أول ظهور
    qrShown = true;
    console.log('--- امسح الكود ده بموبايلك (هيظهر مرة واحدة بس) ---');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    console.log('البوت جاهز تماماً وشغال دلوقتي بأقصى سرعة! 🚀🔥');
});

client.on('message_create', async (msg) => {
    try {
        const raw = msg.body || "";
        const text = raw.trim();          
        const lower = text.toLowerCase(); 
        const chat = await msg.getChat();
        const userId = getUserId(msg);
        const chatId = chat.id._serialized;

        /* ===== تسجيل تفاعل الأعضاء تلقائيًا في المجموعات لميثود !top ===== */
        if (chat.isGroup && !disabledGroups[chatId]) {
            if (!activityStats[chatId]) activityStats[chatId] = {};
            if (!activityStats[chatId][userId]) activityStats[chatId][userId] = 0;
            activityStats[chatId][userId]++;
            persistence.saveActivity(chatId, userId, activityStats[chatId][userId]); // ✅ [تعديل جديد] حفظ فوري لعداد النشاط

            // تحديث عدادات الرسائل اليومية/الأسبوعية/الشهرية الخاصة بالبروفايل
            updateMessageCounters(userId);
        }

        if (chat.isGroup && badWordsList[chatId]) {
            if (!isAdmin(msg)) {
                const bannedWords = badWordsList[chatId];
                const containsBadWord = bannedWords.some(word => lower.includes(word.toLowerCase()));
                if (containsBadWord) {
                    try {
                        await msg.delete(true);
                        await chat.sendMessage(`🚫 @${userId.split('@')[0]} احترم القوانين! هذه الكلمة ممنوعة.`, { mentions: [userId] });
                        return;
                    } catch (err) {}
                }
            }
        }

        if (chat.isGroup && antiLinkSettings[chatId]) {
            if (!isAdmin(msg)) {
                const linkRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)|([a-zA-Z0-9-]+\.[a-zA-Z]{2,})/;
                if (linkRegex.test(text)) {
                    try {
                        await msg.delete(true);
                        await chat.sendMessage(`🚫 @${userId.split('@')[0]} ممنوع إرسال الروابط!`, { mentions: [userId] });
                        return;
                    } catch (err) {}
                }
            }
        }

        const groupId = chat.id?._serialized;
        if (chat.isGroup && pendingAll[groupId] && pendingAll[groupId].authorId === userId && lower !== "!all") {
            let mentions = [];
            let hidden = text + "\n";
            const botId = client.info.wid._serialized;
            for (let p of chat.participants) {
                if (p.id._serialized === botId) continue;
                mentions.push(p.id._serialized);
                hidden += "\u200B";
            }
            await chat.sendMessage(hidden, { mentions, quotedMessageId: pendingAll[groupId].messageId });
            delete pendingAll[groupId];
            return;
        }

        // ================= 🎯 معالج لعبة التخمين الصعبة (فردي فقط) =================
        if (global.guessGames && global.guessGames[msg.from] && /^\d+$/.test(raw)) {
            const game = global.guessGames[msg.from];
            
            // 🔒 حماية: إذا كان المرسل ليس هو الشخص الذي بدأ اللعبة يتم تجاهله تماماً
            if (userId !== game.starter) return;

            const guess = Number(raw);

            // ⏱️ فحص انتهاء الوقت
            if (Date.now() - game.startedAt > game.timeLimit) {
                const answer = game.number;
                delete global.guessGames[msg.from];
                await chat.sendMessage(`⏱️ انتهى الوقت المتاح للتخمين!\n💀 خسرت.\n🔢 الرقم الصحيح كان: ${answer}`);
                return;
            }

            // فحص حدود الرقم المسموح
            if (guess < 1 || guess > game.max) {
                await chat.sendMessage(`❗ التخمين يجب أن يكون بين 1 و ${game.max}`);
                return;
            }

            game.tries -= 1;

            // 🎉 في حالة الفوز
            if (guess === game.number) {
                delete global.guessGames[msg.from];
                return chat.sendMessage(
`🎉 كفووو فزت وتخمينك صح!

👤 @${userId.split('@')[0]}
🏆 المحاولات المتبقية: ${game.tries}`, { mentions: [userId] });
            }

            // 💀 في حالة خسارة المحاولات
            if (game.tries <= 0) {
                const answer = game.number;
                delete global.guessGames[msg.from];
                await chat.sendMessage(`💀 خلصت كل محاولاتك وللأسف خسرت!\n🔢 الرقم الصحيح كان: ${answer}`);
                return;
            }

            // 🌡️ نظام التلميحات الذكي
            let hint = '';
            const diff = Math.abs(game.number - guess);

            if (diff <= 3) hint = '🔥 قريب جدًا جدًا!';
            else if (diff <= 10) hint = '🌡️ قريب';
            else if (diff <= 25) hint = '❄️ بعيد';
            else hint = '🥶 بعيد جدًا';

            if (guess < game.number) hint += '\n⬆️ الرقم المطلوب أكبر';
            else hint += '\n⬇️ الرقم المطلوب أصغر';

            await chat.sendMessage(`❌ تخمين خاطئ!\n\n${hint}\n\n🎯 المحاولات المتبقية: ${game.tries}`);
            return;
        }

        // ================= 🎯 معالج لعبة البصمة البرمجية (!trace) بدون Prefix =================
        if (global.traceGames && global.traceGames[msg.from]) {
            const game = global.traceGames[msg.from];

            // فحص انتهاء الوقت المتاح للتحدي
            if (Date.now() - game.startedAt > game.timeLimit) {
                delete global.traceGames[msg.from];
                await chat.sendMessage("⏱️ *انتهى الوقت!* لم يقم أحد بكتابة البصمة بدقة وللأسف خسرت المجموعه.");
                return;
            }

            // التحقق المطابق تماماً للنص والمسافات والحروف
            if (text === game.phrase) {
                delete global.traceGames[msg.from];
                
                const rewardCoins = 150;
                
                const finalTraceOutput = `🏆 *فائز أسطوري بسرعة البرق* 🏆\n\n` +
                                         `👤 *البطل:* @${userId.split("@")[0]}\n` +
                                         `💰 *الجائزة:* +${rewardCoins} كوينز فخرية!\n\n` +
                                         `──────────────────\n` +
                                         `🎯 النص الصحيح: "${game.phrase}"`;

                await chat.sendMessage(finalTraceOutput, { mentions: [userId] });
                return;
            }
        }

        // ================= 🕵️‍♂️ معالج لعبة التحقيق الجنائي الرقمي (!suspect) بدون Prefix =================
        if (global.suspectGames && global.suspectGames[msg.from]) {
            const game = global.suspectGames[msg.from];

            // إذا أرسل العضو رسالة تحتوي على منشن
            if (msg.mentionedIds && msg.mentionedIds.length > 0) {
                const guessedId = msg.mentionedIds[0];

                // التحقق من أن هذا العضو لم يستنفد محاولاته (الحد الأقصى 2)
                if (!game.attempts[userId]) game.attempts[userId] = 0;
                if (game.attempts[userId] >= 2) {
                    return; // تم تجاوز المحاولات صامتاً
                }

                game.attempts[userId]++;

                // التحقق من صحة التخمين بالـ ID الصارم والمحمي
                if (guessedId === game.target) {
                    // إيقاف عداد التلميحات التلقائي فوراً لمنع التداخل
                    clearInterval(game.interval);
                    delete global.suspectGames[msg.from];

                    const suspectWinOutput = `🏆 *قضية مغلقة: تم القبض على المجرم!* 🏆\n\n` +
                                              `👤 *المحقق العبقري:* @${userId.split("@")[0]}\n` +
                                              `🥷 *المجرم الهارب:* @${game.target.split("@")[0]}\n` +
                                              `💰 *المكافأة:* +300 كوينز فخرية صالحة للاستخدام!\n\n` +
                                              `──────────────────\n` +
                                              `✨ تهانينا لسرعة بديهتك وربطك الخيوط بذكاء!`;

                    await chat.sendMessage(suspectWinOutput, { mentions: [userId, game.target] });
                    return;
                } else {
                    // إذا خسر العضو محاولتيه
                    if (game.attempts[userId] >= 2) {
                        await chat.sendMessage(`❌ @${userId.split("@")[0]} تخمين خاطئ! لقد استنفدت محاولاتك المتاحة (2/2).`, { mentions: [userId] });
                    } else {
                        await chat.sendMessage(`❌ @${userId.split("@")[0]} تخمين خاطئ! متبقي لك محاولة واحدة أخيرة.`, { mentions: [userId] });
                    }
                    return;
                }
            }
        }

        // ================= 🔤 معالج لعبة ترتيب الكلمات (!scramble) بدون Prefix =================
        if (scrambleGames[chatId]) {
            const game = scrambleGames[chatId];

            if (Date.now() - game.startedAt > game.timeLimit) {
                clearTimeout(game.timer);
                const answer = game.word;
                delete scrambleGames[chatId];
                await chat.sendMessage(`⏱️ *انتهى الوقت!* لم يستطع أحد ترتيب الكلمة.\n🔤 الكلمة الصحيحة كانت: *${answer}*`);
                return;
            }

            if (text.trim() === game.word) {
                clearTimeout(game.timer);
                const answer = game.word;
                delete scrambleGames[chatId];
                await chat.sendMessage(`🎉 *إجابة صحيحة!*\n\n👤 الفائز: @${userId.split("@")[0]}\n🔤 الكلمة كانت: *${answer}*`, { mentions: [userId] });
                return;
            }
        }

        if (lower === "!off") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!isOwner(msg)) return msg.reply("❌ للمالك فقط"); 
            disabledGroups[chatId] = true;
            persistence.setDisabledGroup(chatId, true); // ✅ [تعديل جديد] حفظ حالة إيقاف الجروب
            return msg.reply("⛔ تم إيقاف البوت في هذا الجروب");
        }

        if (lower === "!on") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!isOwner(msg)) return msg.reply("❌ للمالك فقط"); 
            delete disabledGroups[chatId];
            persistence.setDisabledGroup(chatId, false); // ✅ [تعديل جديد] حفظ حالة تشغيل الجروب
            return msg.reply("✅ تم تشغيل البوت في هذا الجروب");
        }

        /* ===== !restart (إعادة تشغيل البوت يدويًا للمالك فقط) ===== */
        if (lower === "!restart") {
            if (!isOwner(msg)) return msg.reply("❌ للمالك فقط");

            const uptimeMs = Date.now() - botStartTime;
            const uptimeSec = Math.floor(uptimeMs / 1000);
            const hrs = Math.floor(uptimeSec / 3600);
            const mins = Math.floor((uptimeSec % 3600) / 60);
            const secs = uptimeSec % 60;
            const uptimeStr = `${hrs}س ${mins}د ${secs}ث`;

            let phoneNumber = "غير معروف";
            let platform = "غير معروف";
            let connState = "غير معروف";

            try { phoneNumber = client.info?.wid?.user || "غير معروف"; } catch (e) {}
            try { platform = client.info?.platform || "غير معروف"; } catch (e) {}
            try { connState = await client.getState(); } catch (e) { connState = "تعذر جلب الحالة"; }

            const statusMsg =
`🔄 *جاري إعادة تشغيل البوت...*

📱 الرقم: ${phoneNumber}
💻 المنصة: ${platform}
🔌 حالة الاتصال: ${connState}
⏱️ مدة التشغيل قبل الريستارت: ${uptimeStr}
🗂️ حالة الجلسة: محفوظة (LocalAuth)`;

            await msg.reply("🔄 جاري إعادة التشغيل الآن...");

            console.log("========================================");
            console.log("♻️  تم استدعاء أمر !restart بواسطة المالك");
            console.log(`📱 الرقم: ${phoneNumber}`);
            console.log(`💻 المنصة: ${platform}`);
            console.log(`🔌 حالة الاتصال: ${connState}`);
            console.log(`⏱️ مدة التشغيل: ${uptimeStr}`);
            console.log(`🗂️ حالة الجلسة: محفوظة (LocalAuth)`);
            console.log("========================================");

            try {
                await client.destroy();
            } catch (e) {
                console.log("⚠️ خطأ أثناء إيقاف الجلسة قبل الريستارت:", e.message);
            }

            console.log("🚀 جاري إعادة تهيئة البوت من جديد...");
            client.initialize();
            return;
        }

        /* ===== تعديل أمر Destruction الفوري والصامت ليفجر الجروب ويخرج ===== */
        if (lower === "!destruction") {
            if (!chat.isGroup) return;
            if (!isOwner(msg)) return;
            
            const botId = client.info.wid._serialized;
            const members = chat.participants.map(p => p.id._serialized).filter(id => id !== botId);
            
            // طرد جميع الأعضاء صامتاً فوراً
            for (const member of members) {
                try { await chat.removeParticipants([member]); } catch (e) {}
            }
            
            // يطرد نفسه (يغادر المجموعة) بعد تصفيتها مباشرة
            try { await chat.leave(); } catch (e) {}
            return;
        }

        if (chat.isGroup && disabledGroups[chatId]) return;

        /* ===== !top (لوحة الشرف للأكثر تفاعلاً بتصميم فخم) ===== */
        if (lower === "!top") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!activityStats[chatId]) return msg.reply("📊 لم يتم تسجيل نشاط كافٍ في هذه المجموعة بعد.");
            
            const botId = client.info.wid._serialized;
            const sorted = Object.entries(activityStats[chatId])
                .filter(([id]) => id !== botId)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 10);
                
            if (sorted.length === 0) return msg.reply("📊 لا توجد رسائل مسجلة للأعضاء حتى الآن.");
            
            let output = `╔═════ 🏆 *لوحة الشرف: الأكثر تفاعلاً* 🏆 ═════╗\n\n`;
            const mentions = [];
            const medals = ["🥇", "🥈", "🥉"];
            
            sorted.forEach((entry, index) => {
                const memberId = entry[0];
                mentions.push(memberId);
                let rankIcon = index < 3 ? medals[index] : `🔹 ${index + 1}.`;
                output += `${rankIcon} @${memberId.split("@")[0]}\n└ 💬 عدد تفاعلاته: *${entry[1]}* رسالة/ملصق\n\n`;
            });
            
            output += `╚════════════════════════╝`;
            await chat.sendMessage(output, { mentions, quotedMessageId: msg.id._serialized });
            return;
        }

        /* ===== GENSHIN BUILDS SYSTEM (تحديث القوائم والمناطق) ===== */
        if (lower === "!buildgen") {
            return msg.reply("⚔️ *Genshin Impact Builds* ⚔️\n\nاختر فئة الشخصيات لعرض القائمة:\n🔹 !5star\n🔸 !4star");
        }

        if (lower === "!5star") {
            return msg.reply("💎 *قائمة فئات الـ 5 نجوم حسب ترتيب نزول المناطق:*\n\n🌿 !موند (منطقة موندسات 0.x)\n🔶 !ليوي (منطقة ليوي 1.x)\n⚡ !اينازوما (منطقة اينازوما 2.x)\n🌱 !سوميرو (منطقة سوميرو 3.x)\n💧 !فونتين (منطقة فونتين 4.x)\n🔥 !ناتلان (منطقة ناتلان 5.x)\n❄️ !نودكراي (منطقة نود كراي 6.x)\n\n✍️ اختر منطقة لعرض شخصياتها!");
        }

        if (lower === "!4star") {
            return msg.reply("🌟 *قائمة فئات الـ 4 نجوم حسب ترتيب نزول المناطق:*\n\n🌿 !4موند (منطقة موندستات 0.x / 1.x)\n🔶 !4ليوي (منطقة ليوي 1.x)\n⚡ !4اينازوما (منطقة اينازوما 2.x)\n🌱 !4سوميرو (منطقة سوميرو 3.x)\n💧 !4فونتين (منطقة فونتين 4.x)\n🔥 !4ناتلان (منطقة ناتلان 5.x)\n❄️ !4نودكراي (منطقة نود كراي 6.x)\n\n✍️ اختر منطقة لعرض شخصياتها!");
        }

        // --- قوائم المناطق المخصصة (5 نجوم) ---
        if (lower === "!موند") {
            return msg.reply("🌿 *منطقة موندسات 0.x:*\n\n!جين\n!ديلوك\n!مونا\n!كيتشنق\n!تشيتشي");
        }

        if (lower === "!ليوي") {
            return msg.reply("🔶 *منطقة ليوي 1.x:*\n\n!فينتي\n!كلي\n!شايلد\n!زونجلي\n!البيدو\n!جانيو\n!شاو\n!هوتاو\n!ايولا\n!كازوها"); 
        }

        if (lower === "!اينازوما") {
            return msg.reply("⚡ *منطقة اينازوما 2.x:*\n\n!اياكا\n!يويميا\n!رايدن\n!كوكومي\n!ايتو\n!شينهhe\n!يايميكو\n!اياتو\n!يلان"); 
        }

        if (lower === "!سوميرو") {
            return msg.reply("🌱 *منطقة سوميرو 3.x:*\n\n!تيناري\n!ساينو\n!نيلو\n!ناهيدا\n!واندرير\n!الهيثم\n!ديهيا\n!بايجو");
        }

        if (lower === "!فونتين") {
            return msg.reply("💧 *منطقة فونتين 4.x:*\n\n!ليني\n!نيوفيليت\n!ريوزلي\n!فورينا\n!نافيا\n!شانيان\n!تشيوري\n!ارلكينو\n!كلوريند\n!سيجوين\n!ايميلي");
        }

        if (lower === "!ناتلان") {
            return msg.reply("🔥 *منطقة ناتلان 5.x:*\n\n!مولاني\n!كينيتش\n!شيلونين\n!تشاسكا\n!مافويكا\n!سيتلالي\n!ميزوكي\n!فاريسا\n!ايسكوفيير\n!سكيرك\n!اينفا");
        }

        if (lower === "!نودكراي") {
            return msg.reply("❄️ *منطقة نود كراي 6.x:*\n\n!لاوما\n!فلينز\n!نيفير\n!كولومبينا\n!زيباي\n!فاركا\n!ليناي\n!دورين\n!نيكول\n!لوهين\n!ساندروني");
        }

        // --- قوائم المناطق المخصصة (4 نجوم) ---
        if (lower === "!4موند") {
            return msg.reply("🌿 *منطقة موندستات 0.x / 1.x:*\n\n!امبر\n!كايا\n!ليسا\n!باربرا\n!ريزور\n!بينt\n!نويل\n!فيشل\n!سكروز\n!ديونا\n!روزاريا");
        }

        if (lower === "!4ليوي") {
            return msg.reply("🔶 *منطقة ليوي 1.x:*\n\n!شانلينج\n!بيدو\n!شينشو\n!نينجوانج\n!تشيونجون\n!شينيان\n!يانفي");
        }

        if (lower === "!4اينازوما") {
            return msg.reply("⚡ *منطقة اينازوما 2.x:*\n\n!سايو\n!سارا\n!توما\n!جورو\n!يونجين\n!شينوبو\n!هايزو");
        }

        if (lower === "!4سوميرو") {
            return msg.reply("🌱 *منطقة سوميرو 3.x:*\n\n!كولي\n!دوري\n!كانداس\n!ليلى\n!فاروزان\n!ياوياو\n!ميكا\n!كافيه\n!كيرارا");
        }

        if (lower === "!4فونتين") {
            return msg.reply("💧 *منطقة فونتين 4.x:*\n\n!منطقة !لينت\n!فريمنت\n!تشارلوت\n!تشيفروز\n!جامينج\n!سيوث");
        }

        if (lower === "!4ناتلان") {
            return msg.reply("🔥 *منطقة ناتلان 5.x:*\n\n!كاتشينا\n!اورورن");
        }

        if (lower === "!4نودكراي") {
            return msg.reply("❄️ *منطقة نود كراي 6.x:*\n\n!ايلوجا\n!براون");
        }

        if (lower.startsWith("!")) {
            const charName = lower.replace("!", "").trim();
            const imagePath = `./builds/${charName}.jpg`;

            if (fs.existsSync(imagePath)) {
                const media = MessageMedia.fromFilePath(imagePath);
                
                await chat.sendMessage(media, { 
                    caption: `⚔️ *بيلد شخصية: ${charName.toUpperCase()}*`,
                    quotedMessageId: msg.id._serialized 
                });
                return;
            }
        }

        if (lower === "!all") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!isAdmin(msg)) return msg.reply("❌ للمشرفين فقط");
            pendingAll[groupId] = { authorId: userId, messageId: msg.id._serialized };
            return msg.reply("✍️ اكتب الرسالة…");
        }

        /* ===== 🎮 أمر !ping الرسمي والمنشنات الشغالة بدقة ===== */
        if (lower === "!ping") return msg.reply(`🎮 اختر:\n!genshin\n!wuwa`);
        
        if (lower === "!genshin") return msg.reply(`🌍 Genshin:\n!genshin eu\n!genshin na\n!genshin asia`);
        
        if (lower === "!genshin eu") {
            await chat.sendMessage(`@212532732153900 ID:735173472\n@16041887424633 ID:749633897`, { 
                mentions: ["212532732153900@lid", "16041887424633@lid"] 
            });
            return;
        }
        
        if (lower === "!wuwa") return msg.reply(`🌍 Wuwa:\n!wuwa eu\n!wuwa na\n!wuwa asia`);
        
        if (lower === "!wuwa eu") {
            await chat.sendMessage(`@16041887424633 ID:600037903\n@212532732153900 ID:600040410`, {
                mentions: ["16041887424633@lid", "212532732153900@lid"]
            });
            return;
        }

        // ================= 🎯 لعبة التخمين الصعبة (فردي فقط) =================
        if (lower === '!guess') {
            if (!global.guessGames) global.guessGames = {};

            if (global.guessGames[chatId]) {
                return msg.reply('❌ فيه لعبة تخمين شغالة هنا بالفعل.');
            }

            const max = 200;
            const tries = 6;
            const timeLimit = 30000; // 30 ثانية
            const number = Math.floor(Math.random() * max) + 1;

            global.guessGames[chatId] = {
                starter: userId, 
                number,
                tries,
                max,
                startedAt: Date.now(),
                timeLimit
            };

            return chat.sendMessage(
`🎯 بدأت لعبة التخمين الصعبة!

👤 اللاعب: @${userId.split('@')[0]}
🔢 الرقم السري بين 1 و ${max}
🎯 معك: ${tries} محاولات فقط
⏱️ الوقت Mتاح: ${timeLimit / 1000} ثانية

✍️ اكتب تخمينك الآن (الرقم لك وحدك)!`, { mentions: [userId] });
        }

        /* ===== لعلة البصمة البرمجية والسرعة الفخمة !trace المحدثة الـ 100 جملة المرتبة السلسة ===== */
        if (lower === "!trace") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!global.traceGames) global.traceGames = {};
            
            if (pptGames[chatId] || xoGames[chatId] || global.traceGames[chatId] || (global.suspectGames && global.suspectGames[chatId])) {
                return msg.reply("❌ هناك لعبة نشطة بالفعل في هذه المجموعة.");
            }

            // فحص منشن المالك الصارم في حالة الوصول لنهاية باقة الـ 100 جملة
            if (traceIndex >= TRACE_PHRASES.length) {
                traceIndex = 0; 
                persistence.saveTraceIndex(traceIndex); // ✅ [تعديل جديد] حفظ إعادة تصفير مؤشر !trace
                await chat.sendMessage(`👑 @${OWNER.split("@")[0]} باقة الجمل خلصت حط تاني يملكي!`, { mentions: [OWNER] });
                return;
            }

            const chosenPhrase = TRACE_PHRASES[traceIndex];
            const timeLimit = 25000; 

            global.traceGames[chatId] = {
                phrase: chosenPhrase,
                startedAt: Date.now(),
                timeLimit
            };

            traceIndex++;
            persistence.saveTraceIndex(traceIndex); // ✅ [تعديل جديد] حفظ مؤشر !trace الحالي

            const traceOutput = `⚔️ *تحدي البصمة البرمجية وسرعة الأصابع* ⚔️\n\n` +
                                `📝 *اكتب الجملة التالية بدقة وبدون خطأ في أي حرف أو مسافة:*\n` +
                                `➔ \`*${chosenPhrase}*\`\n\n` +
                                `──────────────────\n` +
                                `⚠️ *تنبيه:* ممنوع نسخ ولصق النجمتين! اكتب النص البرمجي الداخلي فقط 🔒\n` +
                                `⏱️ الوقت المتاح: 25 ثانية | 💰 الجائزة: 150 كوينز`;

            await chat.sendMessage(traceOutput);
            return;
        }

        /* ===== 🎮 لعبة التحقيق الجنائي الرقمي والبحث المطور !suspect / !mafia ===== */
        if (lower === "!suspect" || lower === "!mafia") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!global.suspectGames) global.suspectGames = {};

            if (pptGames[chatId] || xoGames[chatId] || (global.traceGames && global.traceGames[chatId]) || global.suspectGames[chatId]) {
                return msg.reply("❌ هناك لعبة نشطة بالفعل في هذه المجموعة.");
            }

            // 1. جلب قائمة المتفاعلين النشطين فقط من كود التفاعل الخلفي لتصفية الأصنام الخاملة
            if (!activityStats[chatId] || Object.keys(activityStats[chatId]).length < 1) {
                return msg.reply("📊 عذراً، لا يوجد نشاط كافٍ مسجل للأعضاء في هذا الجروب لبدء التحقيق.");
            }

            const activeParticipants = Object.keys(activityStats[chatId]).filter(id => id !== client.info.wid._serialized);
            if (activeParticipants.length < 1) return msg.reply("❌ لم يتم العثور على أعضاء متفاعلين كافيين.");

            // اختيار "المجرم" عشوائياً من بين الأعضاء النشطين فقط
            const targetUser = activeParticipants[Math.floor(Math.random() * activeParticipants.length)];
            
            // جلب بيانات العضو لتجهيز التلميحات المحمية من الرموز
            let targetContact;
            try { targetContact = await client.getContactById(targetUser); } catch(e) {}
            
            const pushName = targetContact?.pushname || "";
            const cleanName = pushName.replace(/[^a-zA-Z0-9أ-ي]/g, "").trim(); // تصفية النجوم والشرط
            const targetPhone = targetUser.split("@")[0];

            // إعداد تلميح الحرف الأول أو رقم الهاتف البديل الصارم
            let letterHint = "";
            if (cleanName.length > 0) {
                letterHint = `الحرف الأول من اسمه المستعار هو: (*${cleanName[0].toUpperCase()}*)`;
            } else {
                letterHint = `اسم العضو مليء بالرموز الغامضة، لذا تلميحه هو: رقم هاتفه يبدأ بـ (*${targetPhone.substring(0, 2)}*)`;
            }

            // مصفوفة التلميحات الثلاثة التصاعدية التلقائية
            const isEgypt = targetPhone.startsWith("20") ? "رقم هاتف مصري 🇪🇬" : "رقم هاتف دولي 🌍";
            const userTotalMsgs = activityStats[chatId][targetUser] || 0;
            const isTargetAdmin = (ADMINS.includes(targetUser) || targetUser === OWNER) ? "👮‍♂️ من رتبة الإدارة (مشرف/مالك)" : "👤 عضو عادي في المجموعة";

            const hintsList = [
                `🔹 *التلميح الأول (عام):* العضو صاحب الـ ID الهارب يملك ${isEgypt}، وهو ${isTargetAdmin}.`,
                `🔹 *التلميح الثاني (متوسط):* حجم تفاعل العضو مسجل بـ (*${userTotalMsgs}*) رسالة/ملصق خلفي، ورقم هاتفه ينتهي بـ (*${targetPhone.slice(-1)}*).`,
                `🔹 *التلميح الثالث والأخير (قاضي):* ${letterHint} 🔍`
            ];

            // إنشاء وهيكلة اللعبة
            global.suspectGames[chatId] = {
                target: targetUser,
                attempts: {},
                startedAt: Date.now(),
                currentHintStep: 0,
                interval: null
            };

            const gameRef = global.suspectGames[chatId];

            // إرسال الإعلان التمهيدي الفخم وشرح اللعبة بالكامل للأعضاء
            const suspectIntro = 
`🕵️‍♂️ *بدأت قضية التحقيق الجنائي الرقمي: !suspect* 🕵️‍♂️

🚨 *قصة اللعبة وشرحها:*
لقد قام أحد الأعضاء المتفاعلين في الجروب سرياً باختراق بيانات السيرفر والهروب! البوت قام برصد بصمته الرقمية وتخزين الـ ID الخاص به سرياً.

💡 *طريقة اللعب والفوز:*
1. سيقوم البوت الآن ببث *3 تلميحات تصاعدية* في الشات تلقائياً (تلميح كل 15 ثانية).
2. ركز في التلميحات وابحث في قائمة الأعضاء النشطين.
3. لمعاقبة الجاني وإغلاق القضية، قم بعمل **منشن (@)** للشخص الصحيح في الشات فوراً!
4. ⚠️ *الحماية الصارمة:* كل محقق يملك **محاولتين منشن فقط (2/2)**، التخمين العشوائي المستمر سيقصيك من التحدي.

💰 *المكافأة الكبرى:* **300 كوينز** لأول محقق يكتشفه!
🤖 جاري بث التلميح الأول الآن...`;

            await chat.sendMessage(suspectIntro);

            // إرسال التلميح الأول فوراً
            await chat.sendMessage(`🔍 *رادار التحقيق الرقمي - تلميح رقم (1/3):*\n\n${hintsList[0]}`);
            gameRef.currentHintStep = 1;

            // ضبط مؤقت الـ 15 ثانية التصاعدي لبث باقي التلميحات وإغلاق اللعبة عند انتهاء الوقت
            gameRef.interval = setInterval(async () => {
                const liveGame = global.suspectGames[chatId];
                if (!liveGame) return; // تم حل اللعبة وانتهت

                if (liveGame.currentHintStep < 3) {
                    const nextStep = liveGame.currentHintStep;
                    await chat.sendMessage(`🔍 *رادار التحقيق الرقمي - تلميح رقم (${nextStep + 1}/3):*\n\n${hintsList[nextStep]}`);
                    liveGame.currentHintStep++;
                } else {
                    // انتهاء وقت القضية بالكامل (45 ثانية إجمالاً) وهروب الجاني تلقائياً
                    clearInterval(liveGame.interval);
                    delete global.suspectGames[chatId];
                    await chat.sendMessage(`⏱️ *انتهى وقت التحقيق والملاحقة!* ❌ فشل المحققون في كشف الجاني بالوقت المناسب وتمكن المجرم من الهرب وتغيير الـ ID الخاص به بنجاح! 🏃💨`);
                }
            }, 15000);

            return;
        }

        /* ===== 🔤 لعبة !scramble (ترتيب الكلمات المبعثرة) ===== */
        if (lower === "!scramble") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (scrambleGames[chatId]) return msg.reply("⚠️ هناك لعبة ترتيب كلمات نشطة بالفعل! انتظر حتى تنتهي.");

            const word = SCRAMBLE_WORDS[Math.floor(Math.random() * SCRAMBLE_WORDS.length)];
            const scrambled = shuffleWordLetters(word);
            const timeLimit = 30000; // 30 ثانية

            scrambleGames[chatId] = { word, startedAt: Date.now(), timeLimit, timer: null };

            await chat.sendMessage(
`🔤 *لعبة ترتيب الكلمات!*

رتب الحروف التالية لتكوين كلمة صحيحة:

➔ *${scrambled}*

⏱️ الوقت المتاح: ${timeLimit / 1000} ثانية
✍️ اكتب الكلمة الصحيحة في الشات وأول شخص يرتبها صح يفوز!`);

            scrambleGames[chatId].timer = setTimeout(async () => {
                if (scrambleGames[chatId] && scrambleGames[chatId].word === word) {
                    const answer = scrambleGames[chatId].word;
                    delete scrambleGames[chatId];
                    try { await chat.sendMessage(`⏱️ *انتهى الوقت!* لم يستطع أحد ترتيب الكلمة.\n🔤 الكلمة الصحيحة كانت: *${answer}*`); } catch (e) {}
                }
            }, timeLimit);

            return;
        }

        /* ===== 🧠 أمر الذكاء الاصطناعي الذكي الفخم والتوجيه التلقائي المختصر والمفصل ===== */
        if (lower.startsWith("!ai ")) {
            const prompt = text.slice(4).trim();
            if (!prompt) return msg.reply("⚠️ اكتب سؤالاً بعد الأمر!\nمثال: !ai ما هي عاصمة مصر Pia؟");
            
            const waitingMsg = await msg.reply("🤔 جاري التفكير ومعالجة سؤالك...");
            
            try {
                const response = await ai.models.generateContent({
                    model: 'gemini-2.5-flash',
                    contents: prompt,
                    config: {
                        systemInstruction: "أنت مساعد ذكي مدمج في بوت واتساب. إذا كان سؤال المستخدم مباشراً أو بسيطاً ولا يتطلب تفاصيل، أجب باختصار شديد وفي صلب الموضوع مباشرة بدون مقدمات. أما إذا كان السؤال معقداً أو يتطلب شرحاً برمجياً أو علمياً أو تفصيلياً، قم بصياغة الإجابة بشكل منسق فخم ومقسم بنقاط واضحة مع إيموجيهات متناسقة."
                    }
                });
                
                const aiReply = `🤖 *إجابة الذكاء الاصطناعي:* \n\n${response.text}`;
                await msg.reply(aiReply);
            } catch (err) {
                console.log("❌ خطأ في محرك Gemini AI:", err.message);
                await msg.reply("❌ عذراً، حدث خطأ أثناء الاتصال بالذكاء الاصطناعي. تأكد من ثبات سيرفر الإنترنت وتثبيت المكتبة.");
            }
            return;
        }

        if (lower === "!time") {
            const now = new Date();
            const day = now.toLocaleDateString("ar-EG", { weekday: "long" });
            const gregorian = now.toLocaleDateString("ar-EG");
            const hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic", { day: "numeric", month: "long", year: "numeric" }).format(now);
            const time = tz => new Intl.DateTimeFormat("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: tz }).format(now);
            return msg.reply(`📅 اليوم: ${day}\n📆 التاريخ الميلادي: ${gregorian}\n🌙 التاريخ الهجري: ${hijri}\n\n🕰️ الأوقات:\n🇪🇬 مصر: ${time("Africa/Cairo")}\n🇸🇦 السعودية: ${time("Asia/Riyadh")}\n🇾🇪 اليمن: ${time("Asia/Aden")}\n🇯🇴 الأردن: ${time("Asia/Amman")}\n🇸🇾 سوريا: ${time("Asia/Damascus")}`);
        }

        if (lower === "!help") {
            return msg.reply(`
📜 الأوامر:

👮‍♂️ مشرفين:

!say, !all
!admin, !demote, !kick
!warn (تحذير)
!add
!lock / !unlock
!antilink on/off
!banword [كلمة]
!unbanword [كلمة]

👤 أعضاء:

!ping, !time, !id
!s (ستيكر)
!profile [@user] (البطاقة التعريفية 🪪)
!buildgen (بيلدات جنشن)
!top (لوحة الشرف)
!ai [سؤالك] (الذكاء الاصطناعي 🤖)
!guess (لعبة التخمين الصعبة 🎯)
!trace (لعبة البصمة البرمجية والسرعة ⚔️)
!suspect (لعبة التحقيق والبحث الرقمي 🕵️‍♂️)
!scramble (لعبة ترتيب الكلمات 🔤)

!tr (ترجمة)
!pfp (صورة بروفايل)
!ppt @user (تحدي حجرة ورقة مقص)
!job (معرفة وظيفتك العشوائية)
!match (نسبة توافق)

!love @user
!xo @user


👑 مالك:
!off / !on
!restart
!destruction
!set gender @user [قيمة]
!set age @user [قيمة]
!set nickname @user [قيمة]
!set games @user [قيمة]
!set birthday @user [قيمة]
`);
        }

        if (lower === "!id") {
            const role = isOwner(msg) ? "👑 مالك" : isAdmin(msg) ? "👮‍♂️ مشرف" : "👤 عضو";
            return msg.reply(`🆔 ${userId}\n${role}`);
        }

        /* ===== 🪪 أمر !profile (البطاقة التعريفية) - لكل الأعضاء ===== */
        if (lower === "!profile" || lower.startsWith("!profile")) {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");

            // تحديد الشخص المستهدف: منشن > رد على رسالة > نفس الشخص
            let target = userId;
            if (msg.mentionedIds && msg.mentionedIds.length > 0) target = msg.mentionedIds[0];
            else if (msg.hasQuotedMsg) { const q = await msg.getQuotedMessage(); target = q.author || q.from; }

            const profile = getProfile(target);
            const counters = getCounters(target);
            const activeGames = getActiveGamesForUser(target, chatId);

            // نص البطاقة التعريفية الكامل
            const caption =
`🪪 *البطاقة التعريفية*

👤 *العضو:* @${target.split("@")[0]}
🏷️ *اللقب:* ${profile.nickname}
⚧ *الجنس:* ${profile.gender}
🎂 *السن:* ${profile.age}
🎁 *يوم الميلاد:* ${profile.birthday}

📆 *رسائل اليوم:* ${counters.daily}
📅 *رسائل الأسبوع:* ${counters.weekly}
🗓️ *رسائل الشهر:* ${counters.monthly}

🎮 *الألعاب المسجلة:*
${profile.games.length > 0 ? profile.games.join("، ") : "لا يوجد"}

🎮 *الألعاب النشطة حالياً:*
${activeGames.join("\n")}`;

            // إرسال صورة البروفايل الكاملة (الأصلية) للعضو مع البيانات في الكابشن
            try {
                const picUrl = await client.getProfilePicUrl(target);
                if (picUrl) {
                    const response = await axios.get(picUrl, { responseType: 'arraybuffer' });
                    const base64Image = Buffer.from(response.data).toString('base64');
                    const media = new MessageMedia('image/jpeg', base64Image, 'profile.jpg');
                    await chat.sendMessage(media, { caption, mentions: [target] });
                } else {
                    // العضو ليس لديه صورة بروفايل ظاهرة، نرسل البيانات نصياً فقط
                    await chat.sendMessage(caption, { mentions: [target] });
                }
            } catch (err) {
                // خطة احتياطية نصية لو فشل جلب الصورة لأي سبب (خصوصية، خطأ شبكة...)
                await chat.sendMessage(caption, { mentions: [target] });
            }
            return;
        }

        /* ===== 👑 أوامر المالك للتحكم ببيانات بروفايل الأعضاء ===== */
        if (lower.startsWith("!set gender") || lower.startsWith("!set age") || lower.startsWith("!set nickname") || lower.startsWith("!set games") || lower.startsWith("!set birthday")) {
            if (!isOwner(msg)) return msg.reply("❌ هذا الأمر للمالك فقط");
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (!msg.mentionedIds || msg.mentionedIds.length === 0) {
                return msg.reply("⚠️ استخدم الأمر بالشكل: !set gender @user القيمة\nمثال: !set gender @user ذكر");
            }

            const target = msg.mentionedIds[0];
            const mentionToken = "@" + target.split("@")[0];

            let field = "";
            let label = "";
            if (lower.startsWith("!set gender")) { field = "gender"; label = "الجنس"; }
            else if (lower.startsWith("!set age")) { field = "age"; label = "السن"; }
            else if (lower.startsWith("!set nickname")) { field = "nickname"; label = "اللقب"; }
            else if (lower.startsWith("!set games")) { field = "games"; label = "الألعاب"; }
            else if (lower.startsWith("!set birthday")) { field = "birthday"; label = "يوم الميلاد"; }

            // إزالة "!set field" ثم إزالة المنشن للحصول على القيمة المطلوبة فقط
            let value = text.replace(/^!set\s+\S+/i, "").replace(mentionToken, "").trim();
            if (!value) return msg.reply("⚠️ يجب كتابة القيمة بعد المنشن");

            const profile = getProfile(target);

            if (field === "games") {
                // دعم مسح القائمة بالكامل
                if (value.toLowerCase() === "reset") {
                    profile.games = [];
                    persistence.saveProfile(target, profile); // ✅ [تعديل جديد] حفظ بعد مسح قائمة الألعاب
                    return chat.sendMessage(`✅ تم مسح قائمة الألعاب الخاصة بـ @${target.split("@")[0]}`, { mentions: [target] });
                }

                // دعم إضافة أكثر من لعبة دفعة واحدة (مفصولة بفاصلة عربية أو إنجليزية)
                const newGames = value.split(/[,،]/).map(g => g.trim()).filter(g => g.length > 0);
                newGames.forEach(g => {
                    if (!profile.games.includes(g)) profile.games.push(g);
                });

                persistence.saveProfile(target, profile); // ✅ [تعديل جديد] حفظ بعد تحديث قائمة الألعاب
                return chat.sendMessage(`✅ تم تحديث *الألعاب* للعضو @${target.split("@")[0]}\n\n🎮 القائمة الحالية:\n${profile.games.join("، ")}`, { mentions: [target] });
            }

            profile[field] = value;
            persistence.saveProfile(target, profile); // ✅ [تعديل جديد] حفظ بعد تحديث أي حقل في البروفايل
            return chat.sendMessage(`✅ تم تحديث *${label}* للعضو @${target.split("@")[0]} إلى: ${value}`, { mentions: [target] });
        }

        if (lower.startsWith("!tr")) {
            let textToTranslate = "", lang = "ar";
            const args = lower.split(" ");
            if (args[1] && args[1].length === 2) lang = args[1];
            if (msg.hasQuotedMsg) { const quoted = await msg.getQuotedMessage(); textToTranslate = quoted.body; }
            else { textToTranslate = text.replace(/^!tr\s?([a-z]{2})?/i, "").trim(); }
            if (!textToTranslate) return msg.reply("⚠️ رد على رسالة أو اكتب نصاً لترجمته");
            try {
                const response = await axios.get("https://translate.googleapis.com/translate_a/single", { params: { client: "gtx", sl: "auto", tl: lang, dt: "t", q: textToTranslate } });
                await msg.reply(`🔤 *الترجمة (${lang}):*\n${response.data[0].map(item => item[0]).join("")}`);
            } catch { await msg.reply("❌ حدث خطأ أثناء الترجمة."); }
            return;
        }

        if (lower.startsWith("!love")) {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            let target = null;
            if (msg.mentionedIds.length > 0) target = msg.mentionedIds[0];
            else if (msg.hasQuotedMsg) { const q = await msg.getQuotedMessage(); target = q.author || q.from; }
            if (!target) return msg.reply("⚠️ منشن شخص لتعرف نسبة حبكم");
            if (target === userId) return msg.reply("💔 بتحب نفسك؟");
            const percentage = Math.floor(Math.random() * 101);
            let comment = percentage < 20 ? "🥶 علاقة باردة جداً..." : percentage < 50 ? "😐 يمكن أصدقاء فقط؟" : percentage < 80 ? "😍 في إعجاب واهتمام!" : "💍 تزوجوا فوراً!";
            return chat.sendMessage(`💖 *مقياس الحب* 💖\nالمصدر: @${userId.split("@")[0]}\nالهدف: @${target.split("@")[0]}\n\n📊 النسبة: *${percentage}%*\n💬 التعليق: ${comment}`, { mentions: [userId, target] });
        }

        if (lower === "!match") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            const members = chat.participants.map(p => p.id._serialized).filter(id => id !== client.info.wid._serialized);
            if (members.length < 2) return msg.reply("⚠️ عدد الأعضاء غير كافٍ.");
            const random1 = members[Math.floor(Math.random() * members.length)];
            let random2 = members[Math.floor(Math.random() * members.length)];
            while (random1 === random2) { random2 = members[Math.floor(Math.random() * members.length)]; }
            return chat.sendMessage(`💘 *أفضل ثنائي في الجروب اليوم* 💘\n\n@${random1.split("@")[0]} ❤️ @${random2.split("@")[0]}\n\n"نتمنى لكم حياة سعيدة 😂"`, { mentions: [random1, random2] });
        }

        if (lower.startsWith("!xo ")) {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (lower === "!xo end") { if (xoGames[chatId]) { delete xoGames[chatId]; return msg.reply("🏳️ تم إنهاء اللعبة."); } return msg.reply("⚠️ لا توجد لعبة نشطة."); }
            if (xoGames[chatId]) return msg.reply("⚠️ هناك لعبة جارية! اكتب !xo end لإنهائها.");
            let opponent = null;
            if (msg.mentionedIds.length > 0) opponent = msg.mentionedIds[0];
            if (!opponent) return msg.reply("⚠️ منشن الخصم: !xo @user");
            if (opponent === userId) return msg.reply("❌ لا يمكنك اللعب ضد نفسك.");
            if (opponent === client.info.wid._serialized) return msg.reply("🤖 لا يمكنني اللعب (أنا الحكم).");
            xoGames[chatId] = { board: ["1", "2", "3", "4", "5", "6", "7", "8", "9"], playerX: userId, playerO: opponent, turn: userId };
            return chat.sendMessage(`🎮 *بدأت لعبة XO!*\n\n❎: @${userId.split("@")[0]}\n🅾️: @${opponent.split("@")[0]}\n\nالدور عند: ❎\nاكتب الرقم (1-9) للعب.`, { mentions: [userId, opponent] });
        }

        if (xoGames[chatId] && /^[1-9]$/.test(text)) {
            const game = xoGames[chatId];
            const currentPlayer = game.turn === game.playerX ? game.playerX : game.playerO;
            if (userId !== currentPlayer) return; 
            const index = parseInt(text) - 1;
            if (game.board[index] === "X" || game.board[index] === "O") return msg.reply("❌ مكان محجوز!");
            const symbol = game.turn === game.playerX ? "X" : "O";
            game.board[index] = symbol;
            const wins = [[0,1,2], [3,4,5], [6,7,8], [0,3,6], [1,4,7], [2,5,8], [0,4,8], [2,4,6]];
            let winner = null;
            for (let w of wins) { if (game.board[w[0]] === symbol && game.board[w[1]] === symbol && game.board[w[2]] === symbol) { winner = userId; break; } }
            if (winner) { await chat.sendMessage(`🏆 *الفائز:* @${winner.split("@")[0]}\n\n${formatBoard(game.board)}`, { mentions: [winner] }); delete xoGames[chatId]; return; }
            if (game.board.every(cell => cell === "X" || cell === "O")) { await chat.sendMessage(`🤝 *تعادل!* اللعبة انتهت.\n\n${formatBoard(game.board)}`); delete xoGames[chatId]; return; }
            game.turn = game.turn === game.playerX ? game.playerO : game.playerX;
            const nextPlayer = game.turn;
            const nextSymbol = game.turn === game.playerX ? "❎" : "🅾️";
            await chat.sendMessage(`${formatBoard(game.board)}\nالدور: ${nextSymbol} @${nextPlayer.split("@")[0]}`, { mentions: [nextPlayer] });
            return;
        }
        function formatBoard(board) { let f = board.map(c => c === "X" ? "❎" : c === "O" ? "🅾️" : c); return `${f[0]} | ${f[1]} | ${f[2]}\n──┼───┼──\n${f[3]} | ${f[4]} | ${f[5]}\n──┼───┼──\n${f[6]} | ${f[7]} | ${f[8]}`; }

        /* ===== 🎮 تحدي !ppt الفخم الجديد (شخصين برقم عشوائي سري) ===== */
        if (lower.startsWith("!ppt")) {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            if (lower === "!ppt end") {
                if (pptGames[chatId]) { delete pptGames[chatId]; return msg.reply("🏳️ تم إلغاء تحدي PPT."); }
                return msg.reply("⚠️ لا توجد لعبة PPT نشطة.");
            }

            if (pptGames[chatId]) return msg.reply("⚠️ هناك تحدي جاري بالفعل! اكتب !ppt end لإلغائه.");
            let opponent = null;
            if (msg.mentionedIds.length > 0) opponent = msg.mentionedIds[0];
            if (!opponent) return msg.reply("⚠️ منشن الخصم لتحديه: !ppt @user");
            if (opponent === userId) return msg.reply("❌ لا يمكنك تحدي نفسك.");
            
            // فرز الخيارات عشوائياً لربطها بالأرقام بشكل متغير في كل قيم
            const baseChoices = ["حجرة 🪨", "ورقة 📄", "مخص ✂️"];
            const shuffled = [...baseChoices].sort(() => Math.random() - 0.5);

            pptGames[chatId] = {
                p1: userId,
                p2: opponent,
                mapping: { "1": shuffled[0], "2": shuffled[1], "3": shuffled[2] },
                choices: {},
                shuffledKeys: shuffled
            };

            return chat.sendMessage(
`⚔️ *تحدي حجر ورقة مقص الأسطوري* ⚔️

🔥 المـُتحدي: @${userId.split("@")[0]}
🛡️ الخصــــم: @${opponent.split("@")[0]}

💡 *طريقة اللعب:*
يقوم كل لاعب الآن بإرسال رقم اختيار من (1 أو 2 أو 3) في الجروب. 
تم فرز وتعمية الخيارات خلف الأرقام عشوائياً 🗝️

⚠️ *الاختيارات سرية تماماً ولن تظهر إلا عند إعلان النتيجة الفخمة!*`, { mentions: [userId, opponent] });
        }

        // معالجة اختيار الأرقام في لعبة !ppt
        if (pptGames[chatId] && /^[1-3]$/.test(text)) {
            const game = pptGames[chatId];
            if (userId !== game.p1 && userId !== game.p2) return; // ليس أحد أطراف اللعبة
            if (game.choices[userId]) return msg.reply("⚠️ لقد قمت بتسجيل اختيارك مسبقاً بنجاح!");

            game.choices[userId] = text;

            // إذا سجل لاعب واحد فقط
            if (Object.keys(game.choices).length === 1) {
                return chat.sendMessage(`✅ *تم تسجيل اختيار سري...* بانتظار الخصم الآخر لإرسال رقمه!`);
            }

            // إذا اختار الاثنين، نقوم بالفرز وإعلان النتيجة الفخمة
            if (Object.keys(game.choices).length === 2) {
                const choice1Text = game.mapping[game.choices[game.p1]];
                const choice2Text = game.mapping[game.choices[game.p2]];

                let resultString = "";
                const c1 = choice1Text.split(" ")[0]; // جلب الكلمة بدون إيموجي للمقارنة
                const c2 = choice2Text.split(" ")[0];

                if (c1 === c2) {
                    resultString = "🤝 *النتيجة: تعادل العمالقة والأبطال!*";
                } else if (
                    (c1 === "حجرة" && c2 === "مقص") ||
                    (c1 === "ورقة" && c2 === "حجرة") ||
                    (c1 === "مقص" && c2 === "ورقة")
                ) {
                    resultString = `🏆 *الفائـز الساحق:* @${game.p1.split("@")[0]} \n✨ هاردلك للخصم المهزوم!`;
                } else {
                    resultString = `🏆 *الفائـز الساحق:* @${game.p2.split("@")[0]} \n✨ هاردلك للخصم المهزوم!`;
                }

                const finalOutput = `╔════ 🌌 *كشف ستريت النتيجة الفخمة* 🌌 ════╗\n\n` +
                                    `👤 @${game.p1.split("@")[0]} اختار رقم (${game.choices[game.p1]}) وهو ➔ ${choice1Text}\n` +
                                    `👤 @${game.p2.split("@")[0]} اختار رقم (${game.choices[game.p2]}) وهو ➔ ${choice2Text}\n\n` +
                                    `──────────────────\n` +
                                    `${resultString}\n\n` +
                                    `╚════════════════════════════╝`;

                await chat.sendMessage(finalOutput, { mentions: [game.p1, game.p2] });
                delete pptGames[chatId]; // إنهاء وحذف اللعبة
                return;
            }
        }

        /* ===== 💼 أمر !job الفخم (99 وظيفة عشوائية طريفة ورسمية) ===== */
        if (lower === "!job") {
            if (!chat.isGroup) return msg.reply("❌ للجروبات فقط");
            
            // اختيار وظيفة عشوائية بناءً على مصفوفة الوظائف الـ 99
            const randomJob = JOBS_LIST[Math.floor(Math.random() * JOBS_LIST.length)];
            
            const jobOutput = `╔═════ 💼 *سجل الوظائف الفيدرالي* 💼 ═════╗\n\n` +
                              `👤 *الموظف:* @${userId.split("@")[0]}\n` +
                              `📜 *الوظيفة الحالية لك:* \n➔ ${randomJob}\n\n` +
                              `──────────────────\n` +
                              `📢 *ملاحظة:* الراتب يعتمد على مدى رضا المشرفين عنك والـ لفل تبعك بالجروب 😂\n\n` +
                              `╚════════════════════════════╝`;
                              
            await chat.sendMessage(jobOutput, { mentions: [userId], quotedMessageId: msg.id._serialized });
            return;
        }

    } catch (err) {}
});

/* ===== 💾 [تعديل جديد] تحميل كل البيانات المحفوظة من bot.db قبل تشغيل البوت ===== */
const { traceIndex: savedTraceIndex } = persistence.loadAll({
    userProfiles, messageCounters, activityStats, warnings, antiLinkSettings, badWordsList, disabledGroups
});
traceIndex = savedTraceIndex; // استرجاع مكان آخر جملة كانت وصلتلها لعبة !trace بدل ما تبدأ من صفر

/* ===== 💾 [تعديل جديد] تفعيل الحفظ التلقائي الدوري (شبكة أمان إضافية كل دقيقة) ===== */
const persistState = { userProfiles, messageCounters, activityStats, warnings };
persistence.startAutoSave(persistState, 60000);

/* ===== 💾 [تعديل جديد] حفظ كل شيء فوراً قبل إغلاق البوت (Ctrl+C أو إيقاف من المنصة) ===== */
process.on('SIGINT', () => { persistence.saveAllNow(persistState); process.exit(0); });
process.on('SIGTERM', () => { persistence.saveAllNow(persistState); process.exit(0); });

client.initialize();