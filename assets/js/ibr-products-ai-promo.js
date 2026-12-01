
/* =========================================================
   IBR20 — Products AI Assistant Promotion
   Version: 1.0.0

   الوظيفة:
   - زر دائم للوصول إلى مساعد IBR AI.
   - بطاقة ترحيبية للزائر الجديد.
   - عدم إظهار البطاقة للحسابات المسجلة.
   - تذكر ظهور البطاقة وإغلاقها.
   - عدم إنشاء محادثة أو الاتصال بقاعدة البيانات.
   - مراقبة تغير حالة تسجيل الدخول.
========================================================= */

(function () {
    "use strict";

    if (window.IBRProductsAIPromo) return;

    const CONFIG = Object.freeze({
        version: "1.0.0",

        assistantUrl: "ibr-ai.html",

        seenKey: "ibr20_products_ai_promo_seen_v1",

        selectors: {
            toolbar: ".catalog-toolbar",
            filterRow: ".filter-row",
            sortSelect: "#sort-price"
        }
    });

    const state = {
        initialized: false,
        authReady: false,
        isAuthenticated: false,
        card: null,
        button: null,
        unsubscribeAuth: null
    };

    function readSeenState() {
        try {
            return localStorage.getItem(CONFIG.seenKey) === "1";
        } catch (error) {
            console.warn(
                "IBR AI Promo: localStorage unavailable."
            );

            return true;
        }
    }

    function markAsSeen() {
        try {
            localStorage.setItem(CONFIG.seenKey, "1");
        } catch (error) {
            console.warn(
                "IBR AI Promo: Could not save display state."
            );
        }
    }

    function createElement(tag, className, text) {
        const element = document.createElement(tag);

        if (className) {
            element.className = className;
        }

        if (typeof text === "string") {
            element.textContent = text;
        }

        return element;
    }

    function createAssistantButton() {
        const toolbar = document.querySelector(
            CONFIG.selectors.filterRow
        );

        if (!toolbar) {
            console.warn(
                "IBR AI Promo: Product filter row not found."
            );
            return;
        }

        if (
            document.getElementById(
                "ibr-products-ai-button"
            )
        ) {
            return;
        }

        const link = createElement(
            "a",
            "ibr-products-ai-button"
        );

        link.id = "ibr-products-ai-button";
        link.href = CONFIG.assistantUrl;

        link.setAttribute(
            "aria-label",
            "افتح مساعد IBR الذكي"
        );

        const icon = createElement(
            "span",
            "ibr-products-ai-button-icon",
            "✦"
        );

        icon.setAttribute("aria-hidden", "true");

        const label = createElement(
            "span",
            "ibr-products-ai-button-label",
            "اسأل مساعد IBR"
        );

        const arrow = createElement(
            "span",
            "ibr-products-ai-button-arrow",
            "←"
        );

        arrow.setAttribute("aria-hidden", "true");

        link.append(icon, label, arrow);

        const sortSelect = document.querySelector(
            CONFIG.selectors.sortSelect
        );

        if (sortSelect && sortSelect.parentNode === toolbar) {
            sortSelect.insertAdjacentElement(
                "afterend",
                link
            );
        } else {
            toolbar.appendChild(link);
        }

        state.button = link;
    }

    function createWelcomeCard() {
        if (
            document.getElementById(
                "ibr-products-ai-welcome"
            )
        ) {
            return;
        }

        const toolbar = document.querySelector(
            CONFIG.selectors.toolbar
        );

        if (!toolbar || !toolbar.parentNode) return;

        const card = createElement(
            "section",
            "ibr-products-ai-welcome"
        );

        card.id = "ibr-products-ai-welcome";

        card.setAttribute("dir", "rtl");

        card.setAttribute(
            "aria-labelledby",
            "ibr-products-ai-title"
        );

        const content = createElement(
            "div",
            "ibr-products-ai-content"
        );

        const visual = createElement(
            "div",
            "ibr-products-ai-visual"
        );

        const visualIcon = createElement(
            "span",
            "ibr-products-ai-visual-icon",
            "✦"
        );

        visualIcon.setAttribute(
            "aria-hidden",
            "true"
        );

        const visualCaption = createElement(
            "span",
            "ibr-products-ai-visual-caption",
            "IBR AI"
        );

        visual.append(
            visualIcon,
            visualCaption
        );

        const textContent = createElement(
            "div",
            "ibr-products-ai-text"
        );

        const eyebrow = createElement(
            "span",
            "ibr-products-ai-eyebrow",
            "تجربة تسوق أكثر سهولة"
        );

        const heading = createElement(
            "h2",
            "",
            "هل تحتاج مساعدة في اختيار أثاثك؟"
        );

        heading.id = "ibr-products-ai-title";

        const description = createElement(
            "p",
            "",
            "اكتشف مساعد IBR، واستكشف المنتجات وخيارات التخصيص، واحصل على المساعدة في الوصول إلى ما يناسب احتياجك."
        );

        const actions = createElement(
            "div",
            "ibr-products-ai-actions"
        );

        const startLink = createElement(
            "a",
            "ibr-products-ai-start",
            "اكتشف مساعد IBR"
        );

        startLink.href = CONFIG.assistantUrl;

        const secondary = createElement(
            "span",
            "ibr-products-ai-secondary",
            "مساعدك لاكتشاف خيارات الأثاث"
        );

        actions.append(
            startLink,
            secondary
        );

        textContent.append(
            eyebrow,
            heading,
            description,
            actions
        );

        const closeButton = createElement(
            "button",
            "ibr-products-ai-close",
            "×"
        );

        closeButton.type = "button";

        closeButton.setAttribute(
            "aria-label",
            "إغلاق بطاقة مساعد IBR"
        );

        closeButton.addEventListener("click", function () {
            markAsSeen();
            removeWelcomeCard();
        });

        card.append(
            visual,
            content,
            closeButton
        );

        card.addEventListener("keydown", function (event) {
            if (event.key === "Escape") {
                markAsSeen();
                removeWelcomeCard();
            }
        });

        toolbar.parentNode.insertBefore(
            card,
            toolbar
        );

        state.card = card;

        markAsSeen();
    }

    function removeWelcomeCard() {
        if (state.card) {
            state.card.remove();
            state.card = null;
        }

        const existing = document.getElementById(
            "ibr-products-ai-welcome"
        );

        if (existing) existing.remove();
    }

    function isCustomerAuthenticated() {
        const auth = window.IBRAuth;

        if (!auth || typeof auth.getState !== "function") {
            return null;
        }

        try {
            const authState = auth.getState();

            if (!authState || !authState.initialized) {
                return null;
            }

            return Boolean(authState.isAuthenticated);
        } catch (error) {
            console.error(
                "IBR AI Promo: Authentication check failed.",
                error
            );

            return null;
        }
    }

    function updateAuthentication(authState) {
        if (!authState || !authState.initialized) {
            return;
        }

        state.authReady = true;

        state.isAuthenticated = Boolean(
            authState.isAuthenticated
        );

        if (state.isAuthenticated) {
            removeWelcomeCard();
        }
    }

    async function initializeAuthentication() {
        const auth = window.IBRAuth;

        if (!auth || typeof auth.getState !== "function") {
            return false;
        }

        try {
            if (typeof auth.init === "function") {
                await auth.init();
            }

            const currentState = auth.getState();

            updateAuthentication(currentState);

            if (typeof auth.subscribe === "function") {
                state.unsubscribeAuth = auth.subscribe(
                    updateAuthentication
                );
            }

            return Boolean(
                currentState && currentState.initialized
            );
        } catch (error) {
            console.error(
                "IBR AI Promo: Authentication initialization failed.",
                error
            );

            return false;
        }
    }

    async function initialize() {
        if (state.initialized) return;

        state.initialized = true;

        createAssistantButton();

        const authReady =
            await initializeAuthentication();

        if (!authReady) {
            console.warn(
                "IBR AI Promo: Welcome card withheld because authentication state is unavailable."
            );

            return;
        }

        if (state.isAuthenticated) return;

        if (readSeenState()) return;

        createWelcomeCard();
    }

    function destroy() {
        removeWelcomeCard();

        if (state.unsubscribeAuth) {
            state.unsubscribeAuth();
            state.unsubscribeAuth = null;
        }

        state.initialized = false;
    }

    window.IBRProductsAIPromo = Object.freeze({
        version: CONFIG.version,
        initialize,
        destroy,

        getState: function () {
            return {
                initialized: state.initialized,
                authReady: state.authReady,
                isAuthenticated: state.isAuthenticated,
                welcomeVisible: Boolean(state.card),
                buttonVisible: Boolean(state.button)
            };
        }
    });

    if (document.readyState === "loading") {
        document.addEventListener(
            "DOMContentLoaded",
            initialize,
            { once: true }
        );
    } else {
        initialize();
    }

})();
