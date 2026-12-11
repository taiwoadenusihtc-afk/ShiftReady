/* Text for the technician-facing screens (the check flow) in English and Arabic.
   Supervisor and compliance screens are English only. The Arabic should be reviewed by a
   native speaker at the plant before go-live. */
window.SRText = (function () {
  "use strict";
  const en = {
    dir: "ltr", toggle: "عربي", checking: "Checking {name}", cancel: "Cancel", stepOf: "{n} of 4",
    consentTitle: "Camera consent", consentAgree: "I agree to the camera scan", consentDecline: "I do not want the camera",
    consentNote: "Your supervisor records your answer. You can change it at any time.",
    scanTitle: "Face scan", scanHelp: "Face the camera in good, even light and hold still for {s} seconds.",
    startScan: "Start camera scan", recordClip: "Record a clip", camOff: "Camera off", live: "Live camera", clip: "Recorded clip", scanDone: "Scan complete",
    noScan: "Continue without the face scan", noScanReason: "Reason", noScanGo: "Continue without the scan",
    reasons: { "Technician declined the camera": "Technician declined the camera", "Camera not available": "Camera not available", "Scan failed in the conditions": "Scan failed in the conditions" },
    declined: "This technician has declined the camera. The check continues with the questions and the reaction test.",
    videoNote: "Video is analysed on this phone. It is not stored or uploaded.",
    clipHelpDemo: "The live camera is not available in this hosted demo. Tap Record a clip, film the face for {s} seconds, then confirm the video; it is analysed the same way.",
    clipHelpHttp: "Live camera needs the secure (HTTPS) address. Record a {s}-second clip instead.",
    loadingModel: "Loading the face model…", modelFailed: "The face model could not load. Check the connection and try again.",
    faceFound: "Face found. Hold still. {n} seconds left.", lookFace: "Looking for a face. Hold the phone at arm's length with the face in the oval.",
    tooDark: "Too dark. Face a window or a light so the face is lit from the front.", moveCloser: "Face found but small. Bring the phone a little closer. {n} seconds left.",
    noFace: "No face was found. Hold the phone at arm's length with the face filling the oval, facing a light, then try again.",
    scanComplete: "Scan complete ({fps} frames a second, {q} signal). These are unvalidated estimates.", scanBad: "Scan not usable: {why} Try again.",
    simulated: "Simulated readings loaded. These are not measurements.", useSim: "No camera? Use simulated readings (training)", simGo: "Use simulated readings",
    profiles: { rested: "Rested", tired: "Short of sleep", heat: "Heat strain" },
    pulse: "Pulse", breathing: "Breathing", eyes: "Eye closure", blink: "Blink rate", signal: "Signal", notMeasured: "not measured",
    needsLonger: "needs a 20-second scan or longer", noHrv: "Heart-rate variability is not measured from camera video.", simValues: "Simulated values.",
    notScanned: "No face scan", baseline: "baseline", reference: "reference", approx: "approximate", notAMeasure: " (not a measurement)",
    nextReaction: "Next: reaction test",
    reactionTitle: "Reaction test", reactionHelp: "Hand the phone to the technician. Tap the pad as soon as it turns solid. Five rounds. Tapping early counts as a false start.",
    tapBegin: "Tap to begin", wait: "Wait…", tap: "TAP", early: "Too early. Tap to retry", done: "Done",
    rxAvg: "Average {m} ms", rxDetail: "{d} the {b} ms {w}. Slow responses over 500 ms: {l}. False starts: {f}.", slower: "{n} ms slower than", faster: "{n} ms faster than",
    measured: "Measured", nextQuestions: "Next: hydration and heat",
    qTitle: "Hydration and heat", urine: "Urine colour at the last toilet visit", urineHelp: "1 to 3 is well hydrated. 6 and above suggests fluids are needed.",
    urineAria: "Urine colour, 1 pale to 8 dark",
    water: "Water in the last 4 hours", waterOpts: ["Less than 1 cup", "1 to 2 cups", "3 to 4 cups", "5 cups or more"],
    sleep: "Sleep last night: {h} h", stress: "Self-rated stress", stressHelp: "1 calm, 5 very stressed",
    symptoms: "Any of these right now?", sym: { thirst: "Strong thirst", headache: "Headache", dizzy: "Dizziness", cramp: "Muscle cramps" },
    conditions: "Today's work conditions", temp: "Air temperature (C)", rh: "Humidity (%)", work: "Work intensity", workOpts: ["Light", "Moderate", "Heavy"],
    ppe: "Clothing", ppeOpts: ["Standard coveralls", "Flame-retardant", "Impermeable suit"], heatIndex: "Heat index: {v} C",
    seeResult: "See the result",
    resultLine: { good: "No concerns found. Clear to start the shift.", warn: "One or more areas need attention. Talk to the technician and log an action.", crit: "Hold this technician from starting until you have spoken with them." },
    status: { good: "Ready", warn: "Caution", crit: "Check in", none: "Not taken" },
    areas: { alert: "Alertness", phys: "Body signals", hyd: "Hydration", heat: "Heat exposure", mood: "Stress" },
    attention: "Areas needing attention", none: "None", whatNow: "What to do now",
    camNote: "Body signals were measured by the camera and are unvalidated estimates.", simNote: "Body signals come from a simulated scan, not a measurement.",
    noScanNote: "No face scan: the score uses the other four areas.",
    chat: "Check-in chat", breath: "Breathing exercise", disclaimer: "The score is a screening aid for a conversation, not a diagnosis.",
    chatTitle: "Check-in", chatSub: "For the technician. Not saved.", typeMsg: "Type a message", send: "Send", back: "Back",
    chips: ["I didn't sleep well", "It's very hot out there", "I'm feeling stressed", "I'm fine"],
    chatFirst: { dizzy: "You mentioned feeling dizzy. That matters in this heat. Has someone from the clinic seen you yet?",
      alert: "Your reactions were slower than usual today. Did you get much sleep last night?",
      hyd: "Your answers suggest you may be low on fluids. Have you had a chance to drink some water yet?",
      stress: "You rated your stress as high today. Would you like to say what is weighing on you?",
      fine: "Your check looks fine today. Is there anything on your mind before you start?" },
    chatReply: { urgent: "Please stop and tell your supervisor or the site clinic now. Those symptoms need a person to look at you, not an app.",
      sleep: "Short sleep slows reactions more than most people notice. Ask for critical tasks to be shared today, and take a proper rest break mid-shift.",
      heat: "Drink a cup of water now and keep sipping every 15 to 20 minutes. Take breaks in shade, and speak up early if you get a headache or cramps.",
      stress: "That sounds like a lot to carry into a shift. The one-minute breathing exercise can help. If it keeps building, the employee support line can help too.",
      other: "Thanks for telling me. Is there anything that would make today's shift easier or safer for you?" },
    breathTitle: "One-minute breathing", breathReady: "Ready when you are", breathHelp: "Breathe in for 4 seconds, out for 6. Six rounds.", start: "Start",
    breatheIn: "Breathe in", breatheOut: "Breathe out", round: "Round {n} of 6", breathDone: "Six rounds complete.",
    why: {},
  };
  const ar = {
    dir: "rtl", toggle: "English", checking: "فحص {name}", cancel: "إلغاء", stepOf: "{n} من 4",
    consentTitle: "الموافقة على استخدام الكاميرا", consentAgree: "أوافق على الفحص بالكاميرا", consentDecline: "لا أرغب في استخدام الكاميرا",
    consentNote: "يسجّل المشرف إجابتك، ويمكنك تغييرها في أي وقت.",
    scanTitle: "فحص الوجه", scanHelp: "انظر إلى الكاميرا في إضاءة جيدة ومتساوية، وابقَ ثابتاً لمدة {s} ثوانٍ.",
    startScan: "ابدأ الفحص بالكاميرا", recordClip: "سجّل مقطع فيديو", camOff: "الكاميرا متوقفة", live: "كاميرا مباشرة", clip: "مقطع مسجّل", scanDone: "اكتمل الفحص",
    noScan: "المتابعة بدون فحص الوجه", noScanReason: "السبب", noScanGo: "المتابعة بدون الفحص",
    reasons: { "Technician declined the camera": "رفض الفني استخدام الكاميرا", "Camera not available": "الكاميرا غير متاحة", "Scan failed in the conditions": "تعذّر الفحص في الظروف الحالية" },
    declined: "رفض هذا الفني استخدام الكاميرا. يستمر الفحص بالأسئلة واختبار سرعة الاستجابة.",
    videoNote: "يُحلَّل الفيديو على هذا الهاتف، ولا يُحفظ ولا يُرفع.",
    clipHelpDemo: "الكاميرا المباشرة غير متاحة في هذا العرض التجريبي. اضغط «سجّل مقطع فيديو»، وصوّر الوجه لمدة {s} ثوانٍ، ثم أكّد الفيديو؛ وسيُحلَّل بالطريقة نفسها.",
    clipHelpHttp: "تحتاج الكاميرا المباشرة إلى عنوان آمن (HTTPS). سجّل مقطعاً مدته {s} ثوانٍ بدلاً من ذلك.",
    loadingModel: "جارٍ تحميل نموذج الوجه…", modelFailed: "تعذّر تحميل نموذج الوجه. تحقّق من الاتصال وحاول مرة أخرى.",
    faceFound: "تم العثور على الوجه. ابقَ ثابتاً. متبقٍ {n} ثانية.", lookFace: "جارٍ البحث عن الوجه. أمسك الهاتف على بُعد ذراع واجعل الوجه داخل الإطار البيضاوي.",
    tooDark: "الإضاءة ضعيفة جداً. اتجه نحو نافذة أو مصدر ضوء ليكون الوجه مضاءً من الأمام.", moveCloser: "تم العثور على الوجه لكنه صغير. قرّب الهاتف قليلاً. متبقٍ {n} ثانية.",
    noFace: "لم يُعثر على وجه. أمسك الهاتف على بُعد ذراع واجعل الوجه يملأ الإطار البيضاوي ومتجهاً نحو الضوء، ثم حاول مرة أخرى.",
    scanComplete: "اكتمل الفحص ({fps} إطاراً في الثانية). هذه تقديرات غير معتمدة طبياً.", scanBad: "لا يمكن استخدام الفحص: {why} حاول مرة أخرى.",
    simulated: "تم تحميل قراءات تجريبية. هذه ليست قياسات.", useSim: "لا توجد كاميرا؟ استخدم قراءات تجريبية (للتدريب)", simGo: "استخدم قراءات تجريبية",
    profiles: { rested: "مرتاح", tired: "قلة نوم", heat: "إجهاد حراري" },
    pulse: "النبض", breathing: "التنفس", eyes: "إغلاق العين", blink: "معدل الرمش", signal: "الإشارة", notMeasured: "لم يُقَس",
    needsLonger: "يحتاج إلى فحص مدته 20 ثانية أو أكثر", noHrv: "لا يُقاس تغيّر معدل ضربات القلب من فيديو الكاميرا.", simValues: "قيم تجريبية.",
    notScanned: "بدون فحص الوجه", baseline: "المعتاد", reference: "المرجع", approx: "تقريبي", notAMeasure: " (ليس قياساً)",
    nextReaction: "التالي: اختبار سرعة الاستجابة",
    reactionTitle: "اختبار سرعة الاستجابة", reactionHelp: "أعطِ الهاتف للفني. اضغط على المربع فور تغيّر لونه. خمس جولات. الضغط المبكر يُحتسب بداية خاطئة.",
    tapBegin: "اضغط للبدء", wait: "انتظر…", tap: "اضغط", early: "مبكر جداً. اضغط لإعادة المحاولة", done: "تم",
    rxAvg: "المتوسط {m} ملّي ثانية", rxDetail: "{d} {b} ملّي ثانية ({w}). استجابات أبطأ من 500 ملّي ثانية: {l}. بدايات خاطئة: {f}.", slower: "أبطأ بـ {n} ملّي ثانية من", faster: "أسرع بـ {n} ملّي ثانية من",
    measured: "مُقاس", nextQuestions: "التالي: السوائل والحرارة",
    qTitle: "السوائل والحرارة", urine: "لون البول في آخر زيارة لدورة المياه", urineHelp: "من 1 إلى 3 يعني ترطيباً جيداً. من 6 فما فوق يعني الحاجة إلى السوائل.",
    urineAria: "لون البول، من 1 فاتح إلى 8 داكن",
    water: "الماء خلال آخر 4 ساعات", waterOpts: ["أقل من كوب", "كوب إلى كوبين", "3 إلى 4 أكواب", "5 أكواب أو أكثر"],
    sleep: "النوم الليلة الماضية: {h} ساعة", stress: "تقييمك لمستوى التوتر", stressHelp: "1 هادئ، 5 متوتر جداً",
    symptoms: "هل تشعر بأي مما يلي الآن؟", sym: { thirst: "عطش شديد", headache: "صداع", dizzy: "دوخة", cramp: "تشنجات عضلية" },
    conditions: "ظروف العمل اليوم", temp: "درجة حرارة الهواء (مئوية)", rh: "الرطوبة (%)", work: "شدة العمل", workOpts: ["خفيف", "متوسط", "شاق"],
    ppe: "الملابس", ppeOpts: ["أفرول عادي", "ملابس مقاومة للهب", "بدلة غير منفذة"], heatIndex: "مؤشر الحرارة: {v} درجة مئوية",
    seeResult: "عرض النتيجة",
    resultLine: { good: "لا توجد ملاحظات. جاهز لبدء المناوبة.", warn: "هناك جانب أو أكثر يحتاج إلى انتباه. سيتحدث معك المشرف.", crit: "لا تبدأ العمل قبل أن يتحدث معك المشرف." },
    status: { good: "جاهز", warn: "تنبيه", crit: "مراجعة", none: "لم يُفحص" },
    areas: { alert: "اليقظة", phys: "مؤشرات الجسم", hyd: "الترطيب", heat: "التعرض للحرارة", mood: "التوتر" },
    attention: "جوانب تحتاج إلى انتباه", none: "لا يوجد", whatNow: "ما يجب فعله الآن",
    camNote: "قيست مؤشرات الجسم بالكاميرا، وهي تقديرات غير معتمدة طبياً.", simNote: "مؤشرات الجسم من فحص تجريبي وليست قياساً.",
    noScanNote: "بدون فحص الوجه: تعتمد النتيجة على الجوانب الأربعة الأخرى.",
    chat: "محادثة الاطمئنان", breath: "تمرين التنفس", disclaimer: "النتيجة أداة فحص أولي لبدء الحديث، وليست تشخيصاً طبياً.",
    chatTitle: "اطمئنان", chatSub: "للفني. لا تُحفظ المحادثة.", typeMsg: "اكتب رسالة", send: "إرسال", back: "رجوع",
    chips: ["لم أنم جيداً", "الجو حار جداً في الخارج", "أشعر بالتوتر", "أنا بخير"],
    chatFirst: { dizzy: "ذكرت أنك تشعر بالدوخة، وهذا مهم في هذا الحر. هل فحصك أحد من العيادة؟",
      alert: "كانت استجابتك أبطأ من المعتاد اليوم. هل نمت جيداً الليلة الماضية؟",
      hyd: "تشير إجاباتك إلى أنك قد تحتاج إلى سوائل. هل شربت بعض الماء؟",
      stress: "قيّمت مستوى توترك بأنه مرتفع اليوم. هل تحب أن تخبرنا بما يشغلك؟",
      fine: "فحصك جيد اليوم. هل هناك ما يشغل بالك قبل أن تبدأ؟" },
    chatReply: { urgent: "من فضلك توقف وأخبر مشرفك أو عيادة الموقع الآن. هذه الأعراض تحتاج إلى أن يراك شخص مختص، وليس تطبيقاً.",
      sleep: "قلة النوم تبطئ الاستجابة أكثر مما يلاحظه معظم الناس. اطلب مشاركة المهام الحرجة اليوم، وخذ استراحة كافية في منتصف المناوبة.",
      heat: "اشرب كوباً من الماء الآن، واستمر في الشرب كل 15 إلى 20 دقيقة. خذ استراحاتك في الظل، وأخبر مشرفك مبكراً إذا شعرت بصداع أو تشنجات.",
      stress: "يبدو أن ما تحمله كثير قبل المناوبة. قد يساعدك تمرين التنفس لمدة دقيقة. وإذا استمر الضغط، يمكن لخط دعم الموظفين أن يساعدك.",
      other: "شكراً لإخباري. هل هناك ما يجعل مناوبة اليوم أسهل أو أكثر أماناً لك؟" },
    breathTitle: "تنفّس لمدة دقيقة", breathReady: "ابدأ عندما تكون مستعداً", breathHelp: "شهيق لمدة 4 ثوانٍ، وزفير لمدة 6 ثوانٍ. ست جولات.", start: "ابدأ",
    breatheIn: "شهيق", breatheOut: "زفير", round: "الجولة {n} من 6", breathDone: "اكتملت الجولات الست.",
    why: {
      "No face was found for long enough.": "لم يُعثر على الوجه لمدة كافية.",
      "The camera frame rate was too low.": "معدل إطارات الكاميرا منخفض جداً.",
      "The face was in view for less than 8 seconds.": "ظهر الوجه أقل من 8 ثوانٍ.",
      "The image is too dark.": "الصورة مظلمة جداً.",
      "The pulse signal was too weak. Use brighter, even light and keep the head still.": "إشارة النبض ضعيفة جداً. استخدم إضاءة أقوى ومتساوية وأبقِ الرأس ثابتاً.",
      "The pulse reading was not steady. Keep the head still and try again.": "قراءة النبض غير مستقرة. أبقِ الرأس ثابتاً وحاول مرة أخرى.",
    },
  };
  const packs = { en, ar };
  /** t(lang, key, vars): text with {placeholders} filled in. */
  function t(lang, key, vars) {
    const p = packs[lang] || en;
    let v = key.split(".").reduce((o, k) => (o ? o[k] : undefined), p);
    if (v === undefined) v = key.split(".").reduce((o, k) => (o ? o[k] : undefined), en);
    if (typeof v !== "string") return v;
    return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v;
  }
  /** Chat reply for what the technician typed, in either language. */
  function chatKey(text) {
    const s = String(text).toLowerCase();
    if (/dizz|faint|chest|sick|vomit|harm|دوخ|دوار|إغماء|اغماء|صدر|استفراغ|قيء/.test(s)) return "urgent";
    if (/sleep|tired|exhaust|night|نوم|نمت|تعب|سهر|مرهق/.test(s)) return "sleep";
    if (/water|thirst|drink|hot|heat|ماء|عطش|شرب|حر|حار|حرارة/.test(s)) return "heat";
    if (/stress|worr|anx|pressure|family|home|توتر|قلق|ضغط|عائل|بيت|متوتر/.test(s)) return "stress";
    return "other";
  }
  return { t, chatKey, langs: ["en", "ar"] };
})();
