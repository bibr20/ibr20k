
/* =========================================================
   IBR20 - Advanced Error Monitoring
   Sentry Browser Loader | Privacy First
   Error Monitoring Only - No Replay / No Tracing
   ========================================================= */

(function () {
    "use strict";

    // -----------------------------------------------------
    // 1. تحديد الصفحة واستثناء لوحة الإدارة
    // -----------------------------------------------------

    const pathname = window.location.pathname || "";
    let decodedPath = pathname;

    try {
        decodedPath = decodeURIComponent(pathname);
    } catch (_) { }

    const pathSegments = decodedPath.split("/").filter(Boolean);

    const isAdminPage =
        pathSegments.some(function (segment) {
            return (
                /^admin(?:-[^/]+)?\.html$/i.test(segment) ||
                /^admin$/i.test(segment)
            );
        }) ||
        decodedPath.includes("/الادارة والتحكمات/");

    if (isAdminPage) return;

    // -----------------------------------------------------
    // 2. منع التكرار وتسجيل حالة المراقبة
    // -----------------------------------------------------

    if (window.__IBR_SENTRY_INITIALIZED__) return;

    window.__IBR_SENTRY_INITIALIZED__ = true;

    const state = {
        loaderLoaded: false,
        initialized: false,
        failed: false
    };

    window.__IBR_SENTRY_STATE__ = state;

    // -----------------------------------------------------
    // 3. إعدادات المشروع
    // -----------------------------------------------------

    const SENTRY_LOADER =
        "https://js-de.sentry-cdn.com/023c7f97dc12dd0c566ef29f44b093b4.min.js";

    const isProduction =
        location.hostname === "ibr20.store" ||
        location.hostname === "www.ibr20.store";

    // -----------------------------------------------------
    // 4. أنماط الحقول الحساسة
    // -----------------------------------------------------

    const SENSITIVE_KEY =
        /password|passwd|secret|token|authorization|cookie|session|credential|api.?key|private.?key|email|phone|mobile|address|customer|visitor|payment|card|order.?id|user.?id/i;

    const SENSITIVE_VALUE =
        /^(?:user|request|extra|breadcrumbs|logentry|contexts|tags|fingerprint|modules|debug_meta|threads|sdkProcessingMetadata)$/i;

    // -----------------------------------------------------
    // 5. تنقية النصوص
    // -----------------------------------------------------

    function sanitizeText(value) {
        if (typeof value !== "string") return value;

        return value
            // Bearer tokens
            .replace(
                /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
                "[REDACTED]"
            )

            // JWT
            .replace(
                /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
                "[REDACTED]"
            )

            // Emails
            .replace(
                /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
                "[EMAIL]"
            )

            // Saudi mobile numbers
            .replace(
                /(?:\+?966|00966|0)?5\d{8}\b/g,
                "[PHONE]"
            )

            // Sensitive key-value pairs
            .replace(
                /((?:access_token|refresh_token|visitor_token|token|password|authorization|api_key|secret|cookie)\s*[=:]\s*)[^&\s,;]+/gi,
                "$1[REDACTED]"
            )

            // Query parameters that may contain secrets
            .replace(
                /([?&](?:token|access_token|refresh_token|visitor_token|password|api_key|secret|code)=)[^&#\s]*/gi,
                "$1[REDACTED]"
            );
    }

    // -----------------------------------------------------
    // 6. تنقية الروابط
    // -----------------------------------------------------

    function sanitizeUrl(value) {
        if (typeof value !== "string") return value;

        try {
            const url = new URL(value, window.location.origin);

            // حذف بيانات الدخول إن وجدت
            url.username = "";
            url.password = "";

            // إزالة المعاملات والـ hash
            url.search = "";
            url.hash = "";

            // إخفاء المعرفات الحساسة من المسارات
            const safePath = url.pathname
                .split("/")
                .map(function (segment) {
                    if (
                        /^[0-9]{6,}$/.test(segment) ||
                        /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment) ||
                        /@/.test(segment)
                    ) {
                        return "[REDACTED]";
                    }

                    return sanitizeText(segment);
                })
                .join("/");

            return url.origin + safePath;

        } catch (_) {
            return "[URL]";
        }
    }

    // -----------------------------------------------------
    // 7. تنقية بيانات الحدث بشكل متكرر
    // -----------------------------------------------------

    function sanitizeObject(value, depth) {
        if (depth > 8) return null;

        if (typeof value === "string") {
            return sanitizeText(value);
        }

        if (Array.isArray(value)) {
            return value.map(function (item) {
                return sanitizeObject(item, depth + 1);
            });
        }

        if (!value || typeof value !== "object") {
            return value;
        }

        Object.keys(value).forEach(function (key) {
            if (
                SENSITIVE_KEY.test(key) ||
                SENSITIVE_VALUE.test(key)
            ) {
                delete value[key];
                return;
            }

            if (
                key === "abs_path" ||
                key === "filename" ||
                key === "url" ||
                key === "culprit" ||
                key === "transaction"
            ) {
                if (typeof value[key] === "string") {
                    value[key] = sanitizeUrl(value[key]);
                }

                return;
            }

            // لا نرسل متغيرات الإطارات أو أجزاء الشيفرة
            if (
                key === "vars" ||
                key === "pre_context" ||
                key === "post_context" ||
                key === "context_line"
            ) {
                delete value[key];
                return;
            }

            value[key] = sanitizeObject(value[key], depth + 1);
        });

        return value;
    }

    // -----------------------------------------------------
    // 8. تنقية الحدث قبل إرساله
    // -----------------------------------------------------

    function sanitizeEvent(event) {
        try {
            if (!event || typeof event !== "object") {
                return null;
            }

            const cleanEvent = sanitizeObject(event, 0);

            if (!cleanEvent || typeof cleanEvent !== "object") {
                return null;
            }

            // حذف حقول إضافية لا نحتاجها
            delete cleanEvent.user;
            delete cleanEvent.request;
            delete cleanEvent.extra;
            delete cleanEvent.breadcrumbs;
            delete cleanEvent.contexts;
            delete cleanEvent.tags;
            delete cleanEvent.fingerprint;
            delete cleanEvent.logentry;

            return cleanEvent;

        } catch (_) {
            // الحماية أولاً: منع الإرسال عند فشل التنقية
            return null;
        }
    }

  
    // -----------------------------------------------------
    // 9. إعداد Sentry قبل بدء استقبال الأحداث
    // -----------------------------------------------------

    window.sentryOnLoad = function () {
        try {
            if (!window.Sentry) {
                state.failed = true;
                return;
            }

            window.Sentry.init({
                sendDefaultPii: false,

                environment: isProduction
                    ? "production"
                    : "development",

                // أخطاء JavaScript فقط
                tracesSampleRate: 0,
                profilesSampleRate: 0,

                // تعطيل تسجيل الجلسات
                replaysSessionSampleRate: 0,
                replaysOnErrorSampleRate: 0,
                autoSessionTracking: false,

                // عدم تسجيل تفاعلات المستخدم
                maxBreadcrumbs: 0,

                // عدم جمع سجلات إضافية
                enableLogs: false,

                // حدود البيانات
                maxValueLength: 500,
                normalizeDepth: 3,
                normalizeMaxBreadth: 20,

                // تجاهل جميع Breadcrumbs
                beforeBreadcrumb: function () {
                    return null;
                },

                // تنقية كل حدث قبل الإرسال
                beforeSend: function (event) {
                    return sanitizeEvent(event);
                }
            });

            state.initialized = true;
            state.failed = false;

        } catch (_) {
            state.failed = true;
            state.initialized = false;
        }
    };

    // -----------------------------------------------------
    // 10. تحميل مكتبة Sentry
    // -----------------------------------------------------

    try {
        const existingScript = document.getElementById(
            "ibr20-sentry-loader"
        );

        if (existingScript) return;

        const script = document.createElement("script");

        script.id = "ibr20-sentry-loader";
        script.src = SENTRY_LOADER;
        script.async = true;
        script.crossOrigin = "anonymous";
        script.setAttribute("data-lazy", "no");

        script.onload = function () {
            state.loaderLoaded = true;
        };

        script.onerror = function () {
            state.failed = true;
            window.__IBR_SENTRY_LOAD_FAILED__ = true;
        };

        (document.head || document.documentElement)
            .appendChild(script);

    } catch (_) {
        state.failed = true;
    }

})();
