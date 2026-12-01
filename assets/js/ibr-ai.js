
/* =========================================================
   IBR20 - IBR AI
   Version: 2.2.0

   يعتمد على:
   - window.supabaseClient من store.js
   - window.IBRAuth من auth.js
   - Supabase Edge Function: ibr-agentic-ai

   الوظائف المتاحة حالياً:
   - start_conversation
   - send_message
   - get_history
   - revoke_visitor_access

   v2.1.0:
   - عرض رد المساعد الفعلي عند assistant_status = completed.
   - إعادة المحاولة بنفس request_id عند تعذر الرد (لا تتكرر رسالة العميل).
   - حفظ الرسالة المعلقة محلياً لتنجو من إعادة تحميل الصفحة.
   - مهلة زمنية للطلبات ومنع تكرار عرض الرسائل.
   - يعمل كما كان (حفظ الرسالة فقط) إذا كان المساعد غير مفعّل في الخادم.

   v2.2.0:
   - اقتراح التواصل مع فريق IBR20 عندما يحدده الخادم (assistant_handoff).
========================================================= */

(function () {
    "use strict";

    if (window.IBRAI) {
        return;
    }

    const CONFIG = Object.freeze({
        version: "2.2.0",

        contactPageUrl: "contact.html",

        requestTimeoutMs: 70000,

        endpoint:
            "https://edttlagqjrcqccxnbcej.supabase.co/functions/v1/ibr-agentic-ai",

        maxMessageLength: 4000,
        pageSize: 50,

        visitorStorageKey: "ibr20_ai_visitor_v1",
        customerStoragePrefix: "ibr20_ai_customer_v1_",

        selectors: {
            menuToggle: "#aiMenuToggle",
            mobileNavigation: "#aiMobileNavigation",
            chatArea: "#aiChatArea",
            welcomeMessage: "#aiWelcomeMessage",
            productContext: "#aiProductContext",
            messageForm: "#aiMessageForm",
            messageInput: "#aiMessageInput",
            sendButton: "#aiSendButton",

            characterCount: "#aiCharacterCount",

            connectionStatus: "#aiConnectionStatus",
            connectionText: "#aiConnectionText",

            currentYear: "#aiCurrentYear",

            serviceCards: ".ai-service-card",
            workspaceHeader: ".ai-workspace-header",
            composer: ".ai-composer",
            notice: "#aiServiceNotice"
        }
    });

    const state = {
        initialized: false,
        isSending: false,
        isConnected: false,

        authReady: false,
        authState: null,
        authUnsubscribe: null,

        identityKey: null,
        identityType: null,

        conversationId: null,
        visitorToken: null,
        tokenExpiresAt: null,

        pendingStart: null,
        pendingMessage: null,

        messages: [],
        lastError: null,

        elements: {}
    };

    /* =====================================================
       1. أدوات عامة
    ===================================================== */

    function createRequestId() {
        if (crypto.randomUUID) {
            return crypto.randomUUID();
        }

        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);

        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;

        const hex = Array.from(bytes, byte =>
            byte.toString(16).padStart(2, "0")
        ).join("");

        return [
            hex.slice(0, 8),
            hex.slice(8, 12),
            hex.slice(12, 16),
            hex.slice(16, 20),
            hex.slice(20)
        ].join("-");
    }

    function createVisitorToken() {
        const bytes = new Uint8Array(32);
        crypto.getRandomValues(bytes);

        return Array.from(bytes, byte =>
            byte.toString(16).padStart(2, "0")
        ).join("");
    }

    function getStorage() {
        return window.localStorage;
    }

    function readStorage(key) {
        try {
            const value = getStorage().getItem(key);

            if (!value) {
                return null;
            }

            return JSON.parse(value);
        } catch (error) {
            console.error("IBR AI: Storage read error", error);
            return null;
        }
    }

    function writeStorage(key, value) {
        try {
            getStorage().setItem(
                key,
                JSON.stringify(value)
            );

            return true;
        } catch (error) {
            console.error("IBR AI: Storage write error", error);
            return false;
        }
    }

    function removeStorage(key) {
        try {
            getStorage().removeItem(key);
        } catch (error) {
            console.error("IBR AI: Storage remove error", error);
        }
    }

    function getCustomerStorageKey() {
        if (
            state.identityType !== "customer" ||
            !state.authState?.userId
        ) {
            return null;
        }

        return (
            CONFIG.customerStoragePrefix +
            state.authState.userId
        );
    }

    function getConversationStorageKey() {
        return state.identityType === "customer"
            ? getCustomerStorageKey()
            : CONFIG.visitorStorageKey;
    }

    function getCurrentTime() {
        return new Intl.DateTimeFormat("ar-SA", {
            hour: "2-digit",
            minute: "2-digit"
        }).format(new Date());
    }

    function formatMessageTime(value) {
        if (!value) {
            return getCurrentTime();
        }

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return getCurrentTime();
        }

        return new Intl.DateTimeFormat("ar-SA", {
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    }

    function isValidUUID(value) {
        return typeof value === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
    }

    function isValidVisitorToken(value) {
        return typeof value === "string" &&
            /^[a-f0-9]{64}$/.test(value);
    }

    function isValidPendingMessage(value) {
        return Boolean(
            value &&
            typeof value.content === "string" &&
            value.content.trim() &&
            value.content.length <= CONFIG.maxMessageLength &&
            isValidUUID(value.requestId)
        );
    }

    function getPageSource() {
        const source = new URLSearchParams(window.location.search).get("source");

        return ["product", "cart", "wishlist"].includes(source)
            ? source
            : null;
    }

    function hasRenderedMessage(messageId) {
        if (messageId === undefined || messageId === null) {
            return false;
        }

        return state.messages.some(message =>
            message.id === messageId ||
            message.message_id === messageId
        );
    }

    function initializeProductContext() {
        const container = state.elements.productContext;

        if (!container) {
            return;
        }

        const params = new URLSearchParams(window.location.search);
        const source = params.get("source");

        // سياق سلة المشتريات
        if (source === "cart") {
            let context = null;

            try {
                context = JSON.parse(
                    sessionStorage.getItem("ibr20_ai_cart_context_v1") || "null"
                );
            } catch (error) {
                console.warn("تعذر قراءة سياق السلة:", error);
            }

            const title = document.createElement("strong");
            title.textContent = "سلة مشترياتك";

            const description = document.createElement("p");

            const items = Array.isArray(context?.items)
                ? context.items
                : [];

            if (!items.length) {
                description.textContent =
                    "لم نتمكن من قراءة منتجات السلة. يمكنك كتابة استفسارك مباشرةً.";

                container.replaceChildren(title, description);
                container.hidden = false;
                return;
            }

            description.textContent =
                "المنتجات التي أحضرتها معك من سلة مشترياتك:";

            const list = document.createElement("ul");

            items.forEach(item => {
                const row = document.createElement("li");

                if (item.image) {
                    const image = document.createElement("img");

                    image.src = item.image;
                    image.alt = String(item.name || "صورة المنتج");
                    image.loading = "lazy";
                    image.className = "ai-cart-product-image";

                    row.appendChild(image);
                }

                const name = document.createElement("span");

                name.textContent = String(item.name || "منتج");

                const quantity = document.createElement("span");
                quantity.textContent =
                    " — الكمية: " + String(item.quantity || 1);

                row.append(name, quantity);

                if (item.price_mode === "quote") {
                    const price = document.createElement("span");
                    price.textContent = " — السعر حسب الاتفاق";
                    row.appendChild(price);
                } else if (
                    item.price_mode !== "from" &&
                    Number.isFinite(Number(item.price)) &&
                    item.price !== null
                ) {
                    const price = document.createElement("span");
                    price.textContent =
                        " — السعر: " +
                        Number(item.price).toLocaleString("ar-SA") +
                        " ر.س";
                    row.appendChild(price);
                }

                list.appendChild(row);
            });

            container.replaceChildren(title, description, list);
            container.hidden = false;
            return;
        }


        // سياق القائمة المفضلة
        if (source === "wishlist") {
            let context = null;

            try {
                context = JSON.parse(
                    sessionStorage.getItem("ibr20_ai_wishlist_context_v1") || "null"
                );
            } catch (error) {
                console.warn("تعذر قراءة سياق المفضلة:", error);
            }

            const title = document.createElement("strong");
            title.textContent = "منتجاتك المفضلة";

            const description = document.createElement("p");

            const items = Array.isArray(context?.items)
                ? context.items
                : [];

            if (!items.length) {
                description.textContent =
                    "لم نتمكن من قراءة المنتجات المحفوظة. يمكنك كتابة استفسارك مباشرةً.";

                container.replaceChildren(title, description);
                container.hidden = false;
                return;
            }

            description.textContent =
                "هذه المنتجات التي حفظتها في قوائمك المفضلة:";

            const list = document.createElement("ul");

            items.forEach(item => {
                const row = document.createElement("li");

                if (item.image) {
                    const image = document.createElement("img");
                    image.src = item.image;
                    image.alt = String(item.name || "صورة المنتج");
                    image.loading = "lazy";
                    image.className = "ai-cart-product-image";
                    row.appendChild(image);
                }

                const details = document.createElement("span");

                const name = document.createElement("strong");
                name.textContent = String(item.name || "منتج");
                details.appendChild(name);

                const listName = document.createElement("span");
                listName.textContent =
                    " — القائمة: " + String(item.list_name || "قائمتي المفضلة");
                details.appendChild(listName);

                if (item.category) {
                    const category = document.createElement("span");
                    category.textContent = " — التصنيف: " + String(item.category);
                    details.appendChild(category);
                }

                if (item.sku) {
                    const sku = document.createElement("span");
                    sku.textContent = " — رمز المنتج: " + String(item.sku);
                    details.appendChild(sku);
                }

                if (Number.isFinite(item.price)) {
                    const price = document.createElement("span");
                    price.textContent =
                        " — السعر المحفوظ: " +
                        item.price.toLocaleString("ar-SA") +
                        " ر.س";
                    details.appendChild(price);
                }

                row.appendChild(details);
                list.appendChild(row);
            });

            container.replaceChildren(title, description, list);
            container.hidden = false;
            return;
        }


        // سياق صفحة المنتج
        const productId = params.get("product_id");
        const productSlug = params.get("product_slug");

        if (source !== "product" || (!productId && !productSlug)) {
            container.hidden = true;
            return;
        }

        const title = document.createElement("strong");
        title.textContent = "أنت تستفسر عن منتج من متجر IBR20";

        const description = document.createElement("p");
        description.textContent =
            "تم فتح المساعد من صفحة منتج. يمكنك كتابة سؤالك وإرساله.";

        container.replaceChildren(title, description);
        container.hidden = false;
    }

    /* =====================================================
       2. عناصر الصفحة
    ===================================================== */

    function initializeElements() {
        const selectors = CONFIG.selectors;

        Object.keys(selectors).forEach(key => {
            const selector = selectors[key];

            if (key === "serviceCards") {
                state.elements[key] =
                    document.querySelectorAll(selector);
            } else {
                state.elements[key] =
                    document.querySelector(selector);
            }
        });
    }

    function createElement(tag, className, text) {
        const element = document.createElement(tag);

        if (className) {
            element.className = className;
        }

        if (text !== undefined && text !== null) {
            element.textContent = text;
        }

        return element;
    }

    function setConnectionStatus(status, message) {
        const container = state.elements.connectionStatus;
        const text = state.elements.connectionText;

        if (text) {
            text.textContent = message;
        }

        if (container) {
            container.dataset.status = status;
        }

        state.isConnected = status === "connected";
    }

    function showNotice(message, type) {
        const notice = state.elements.notice;

        if (!notice) {
            return;
        }

        const paragraph = notice.querySelector("p");

        if (paragraph) {
            paragraph.textContent = message;
        }

        notice.dataset.type = type || "info";
        notice.hidden = false;
    }

    function hideNotice() {
        const notice = state.elements.notice;

        if (notice) {
            notice.hidden = true;
        }
    }

    /* =====================================================
       3. واجهة الرسائل
    ===================================================== */

    function hideWelcomeMessage() {
        const welcome = state.elements.welcomeMessage;

        if (welcome) {
            welcome.hidden = true;
        }
    }

    function showWelcomeMessage() {
        const welcome = state.elements.welcomeMessage;

        if (welcome && state.messages.length === 0) {
            welcome.hidden = false;
        }
    }

    function scrollChatToBottom() {
        const area = state.elements.chatArea;

        if (!area) {
            return;
        }

        requestAnimationFrame(() => {
            area.scrollTop = area.scrollHeight;
        });
    }

    function renderMessage(message) {
        const area = state.elements.chatArea;

        if (!area || !message) {
            return null;
        }

        hideWelcomeMessage();

        const sender =
            message.sender_type === "assistant"
                ? "assistant"
                : message.sender_type === "system"
                    ? "system"
                    : "customer";

        const wrapper = createElement(
            "div",
            "ai-message ai-message-" + sender
        );

        const bubble = createElement(
            "div",
            "ai-message-bubble"
        );

        const content = createElement(
            "div",
            "ai-message-content",
            message.content || ""
        );

        const time = createElement(
            "span",
            "ai-message-time",
            formatMessageTime(message.created_at)
        );

        bubble.appendChild(content);
        wrapper.appendChild(bubble);
        wrapper.appendChild(time);

        area.appendChild(wrapper);

        scrollChatToBottom();

        return wrapper;
    }

    function clearRenderedMessages() {
        const area = state.elements.chatArea;

        if (!area) {
            return;
        }

        area.querySelectorAll(".ai-message, .ai-typing-indicator")
            .forEach(element => element.remove());
    }

    function renderHistory(messages) {
        clearRenderedMessages();

        state.messages = Array.isArray(messages)
            ? messages.slice()
            : [];

        state.messages.forEach(message => {
            renderMessage(message);
        });

        if (state.messages.length === 0) {
            showWelcomeMessage();
        }
    }

    function renderHandoffSuggestion(handoff) {
        const area = state.elements.chatArea;

        if (
            !area ||
            !handoff ||
            handoff.suggested !== true ||
            area.querySelector(".ai-message-handoff:last-child")
        ) {
            return;
        }

        const wrapper = createElement(
            "div",
            "ai-message ai-message-system ai-message-handoff"
        );

        const bubble = createElement("div", "ai-message-bubble");

        const text = createElement(
            "div",
            "ai-message-content",
            handoff.reason === "order_data_requires_staff"
                ? "لمتابعة حالة طلبك بدقة، يسعد فريق IBR20 بمساعدتك مباشرة."
                : handoff.reason === "complaint_follow_up"
                    ? "سنهتم بملاحظتك. يمكنك أيضاً التواصل مع فريق IBR20 مباشرة لمتابعة الحالة."
                    : "يمكنك التواصل مع أحد أعضاء فريق IBR20 مباشرة."
        );

        const link = createElement(
            "a",
            "ai-handoff-link",
            "التواصل مع فريق IBR20"
        );

        link.href = CONFIG.contactPageUrl;
        link.rel = "noopener";

        bubble.append(text, link);
        wrapper.appendChild(bubble);
        area.appendChild(wrapper);

        scrollChatToBottom();
    }

    function addLocalSystemMessage(message) {
        const item = {
            sender_type: "system",
            content: message,
            created_at: new Date().toISOString()
        };

        renderMessage(item);
    }

    /* =====================================================
       4. مؤشر الكتابة
    ===================================================== */

    function showTypingIndicator() {
        const area = state.elements.chatArea;

        if (!area) {
            return null;
        }

        const indicator = createElement(
            "div",
            "ai-typing-indicator"
        );

        indicator.setAttribute("aria-label", "جارٍ الإرسال");

        for (let index = 0; index < 3; index++) {
            indicator.appendChild(
                createElement("span", "ai-typing-dot")
            );
        }

        area.appendChild(indicator);
        scrollChatToBottom();

        return indicator;
    }

    /* =====================================================
       5. إعداد المصادقة
    ===================================================== */

    function getAuthState() {
        const auth = window.IBRAuth;

        if (!auth || typeof auth.getState !== "function") {
            return null;
        }

        return auth.getState();
    }

    function getAccessToken() {
        const auth = window.IBRAuth;

        if (!auth || typeof auth.getSession !== "function") {
            return null;
        }

        const session = auth.getSession();

        return session?.access_token || null;
    }

    function determineIdentity(authState) {
        if (
            authState &&
            authState.isAuthenticated &&
            authState.userId
        ) {
            return {
                type: "customer",
                key: "customer:" + authState.userId
            };
        }

        return {
            type: "visitor",
            key: "visitor"
        };
    }

    function saveConversation() {
        const key = getConversationStorageKey();

        if (!key) {
            return;
        }

        writeStorage(key, {
            conversationId: state.conversationId,
            visitorToken: state.visitorToken,
            tokenExpiresAt: state.tokenExpiresAt,
            pendingStart: state.pendingStart,
            pendingMessage: state.pendingMessage
        });
    }

    function loadConversation() {
        const key = getConversationStorageKey();

        if (!key) {
            return;
        }

        const saved = readStorage(key);

        state.conversationId =
            saved?.conversationId || null;

        state.visitorToken =
            saved?.visitorToken || null;

        state.tokenExpiresAt =
            saved?.tokenExpiresAt || null;

        state.pendingStart =
            saved?.pendingStart || null;

        state.pendingMessage =
            isValidPendingMessage(saved?.pendingMessage)
                ? saved.pendingMessage
                : null;

        if (
            state.identityType === "visitor" &&
            state.visitorToken &&
            !isValidVisitorToken(state.visitorToken)
        ) {
            removeStorage(key);

            state.conversationId = null;
            state.visitorToken = null;
            state.tokenExpiresAt = null;
            state.pendingStart = null;
        }
    }

    function clearConversationState() {
        state.conversationId = null;
        state.visitorToken = null;
        state.tokenExpiresAt = null;
        state.pendingStart = null;
        state.pendingMessage = null;
        state.messages = [];

        clearRenderedMessages();
        showWelcomeMessage();
    }

    async function initializeAuthentication() {
        const auth = window.IBRAuth;

        if (!auth) {
            state.authReady = true;
            state.authState = null;
            state.identityType = "visitor";
            state.identityKey = "visitor";

            loadConversation();
            return;
        }

        if (typeof auth.init === "function") {
            await auth.init();
        }

        state.authState = getAuthState();

        const identity = determineIdentity(state.authState);

        state.identityType = identity.type;
        state.identityKey = identity.key;

        loadConversation();

        if (typeof auth.subscribe === "function") {
            state.authUnsubscribe = auth.subscribe(nextState => {
                handleAuthChange(nextState);
            });
        }

        state.authReady = true;
    }

    function handleAuthChange(nextState) {
        const identity = determineIdentity(nextState);

        state.authState = nextState;

        if (identity.key === state.identityKey) {
            return;
        }

        state.identityKey = identity.key;
        state.identityType = identity.type;

        clearConversationState();
        loadConversation();

        if (state.conversationId) {
            loadHistory().catch(handleError);
        }

        updateConnectionMessage();
    }

    /* =====================================================
       6. إعداد اتصال Supabase
    ===================================================== */

    function getSupabaseClient() {
        return window.supabaseClient || null;
    }

    function getPublicApiKey() {
        const client = getSupabaseClient();

        if (
            client &&
            typeof client.supabaseKey === "string"
        ) {
            return client.supabaseKey;
        }

        return null;
    }

    function updateConnectionMessage() {
        if (!state.authReady) {
            setConnectionStatus(
                "connecting",
                "جارٍ تهيئة الاتصال"
            );
            return;
        }

        if (!getSupabaseClient() || !getPublicApiKey()) {
            setConnectionStatus(
                "error",
                "تعذر تهيئة اتصال المتجر"
            );
            return;
        }

        setConnectionStatus(
            "connected",
            state.identityType === "customer"
                ? "متصل بحسابك"
                : "جاهز للبدء كزائر"
        );
    }

    /* =====================================================
       7. طلبات API
    ===================================================== */

    async function apiRequest(action, body, options) {
        const settings = options || {};

        const apiKey = getPublicApiKey();

        if (!apiKey) {
            throw new Error("SUPABASE_CLIENT_NOT_READY");
        }

        const headers = {
            "Content-Type": "application/json",
            "apikey": apiKey
        };

        if (state.identityType === "customer") {
            const accessToken = getAccessToken();

            if (!accessToken) {
                throw new Error("AUTH_SESSION_NOT_READY");
            }

            headers.Authorization = "Bearer " + accessToken;
        }

        if (
            state.identityType === "visitor" &&
            settings.visitorToken
        ) {
            headers["x-ibr-visitor-token"] =
                settings.visitorToken;
        }

        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(),
            CONFIG.requestTimeoutMs
        );

        let response;

        try {
            response = await fetch(CONFIG.endpoint, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    ...body,
                    action
                }),
                signal: controller.signal
            });
        } catch (error) {
            throw new Error(
                error?.name === "AbortError"
                    ? "REQUEST_TIMEOUT"
                    : "NETWORK_ERROR"
            );
        } finally {
            clearTimeout(timer);
        }

        let payload;

        try {
            payload = await response.json();
        } catch (error) {
            throw new Error("INVALID_SERVER_RESPONSE");
        }

        if (!response.ok) {
            const code =
                payload?.code ||
                payload?.error?.code ||
                payload?.error ||
                "REQUEST_FAILED";

            const exception = new Error(
                typeof code === "string"
                    ? code
                    : "REQUEST_FAILED"
            );

            exception.status = response.status;
            exception.payload = payload;

            throw exception;
        }

        return payload;
    }

    /* =====================================================
       8. بدء محادثة
    ===================================================== */

    function isVisitorConversationExpired() {
        if (
            state.identityType !== "visitor" ||
            !state.tokenExpiresAt
        ) {
            return false;
        }

        const expiresAt = new Date(state.tokenExpiresAt).getTime();

        return !Number.isFinite(expiresAt) ||
            expiresAt <= Date.now();
    }

    async function startConversation() {
        if (state.conversationId) {
            if (isVisitorConversationExpired()) {
                throw new Error("VISITOR_TOKEN_EXPIRED");
            }

            return state.conversationId;
        }

        if (state.identityType === "visitor") {
            if (
                state.visitorToken &&
                isVisitorConversationExpired()
            ) {
                throw new Error("VISITOR_TOKEN_EXPIRED");
            }

            if (!state.pendingStart) {
                state.visitorToken = createVisitorToken();

                state.pendingStart = {
                    requestId: createRequestId(),
                    visitorToken: state.visitorToken
                };

                saveConversation();
            }
        } else if (!state.pendingStart) {
            state.pendingStart = {
                requestId: createRequestId()
            };

            saveConversation();
        }

        const body = {
            request_id: state.pendingStart.requestId
        };

        const options = {};

        if (state.identityType === "visitor") {
            body.visitor_token =
                state.pendingStart.visitorToken;

            options.visitorToken =
                state.pendingStart.visitorToken;
        }

        const result = await apiRequest(
            "start_conversation",
            body,
            options
        );

        if (
            result.success !== true ||
            !isValidUUID(result.conversation_id)
        ) {
            throw new Error("CONVERSATION_START_FAILED");
        }

        state.conversationId = result.conversation_id;

        if (state.identityType === "visitor") {
            if (!isValidVisitorToken(result.visitor_token)) {
                throw new Error("INVALID_VISITOR_TOKEN_RESPONSE");
            }

            state.visitorToken = result.visitor_token;
            state.tokenExpiresAt = result.token_expires_at;
        }

        state.pendingStart = null;

        saveConversation();

        return state.conversationId;
    }

    /* =====================================================
       9. استرجاع سجل المحادثة
    ===================================================== */

    async function loadHistory() {
        if (!state.conversationId) {
            return [];
        }

        if (isVisitorConversationExpired()) {
            showNotice(
                "انتهت صلاحية رمز الوصول لهذه المحادثة. يمكنك بدء محادثة جديدة.",
                "warning"
            );

            return [];
        }

        const body = {
            conversation_id: state.conversationId,
            request_id: createRequestId(),
            page_size: CONFIG.pageSize
        };

        const options = {};

        if (state.identityType === "visitor") {
            options.visitorToken = state.visitorToken;
        }

        const result = await apiRequest(
            "get_history",
            body,
            options
        );

        if (result.ok !== true || !Array.isArray(result.messages)) {
            throw new Error("HISTORY_LOAD_FAILED");
        }

        renderHistory(result.messages);

        return result.messages;
    }

    /* =====================================================
       10. إرسال رسالة
    ===================================================== */

    function setSendingState(isSending) {
        state.isSending = isSending;

        const input = state.elements.messageInput;
        const button = state.elements.sendButton;

        if (button) {
            button.disabled =
                isSending ||
                !input ||
                !input.value.trim();
        }

        if (input) {
            input.setAttribute(
                "aria-busy",
                isSending ? "true" : "false"
            );
        }
    }

    async function sendMessage(content) {
        const cleanContent = String(content || "").trim();

        if (!cleanContent) {
            return;
        }

        if (cleanContent.length > CONFIG.maxMessageLength) {
            throw new Error("MESSAGE_TOO_LONG");
        }
        
        await startConversation();

        if (
            state.pendingMessage &&
            state.pendingMessage.content !== cleanContent
        ) {
            if (!state.pendingMessage.savedMessageId) {
                // لم نتأكد من حفظ الرسالة السابقة: يجب إعادة إرسال نصها نفسه.
                throw new Error("PENDING_MESSAGE_RETRY_REQUIRED");
            }

            // الرسالة السابقة محفوظة لكن ردها لم يكتمل؛ يمكن المتابعة برسالة جديدة.
            state.pendingMessage = null;
        }

        if (!state.pendingMessage) {
            state.pendingMessage = {
                content: cleanContent,
                requestId: createRequestId(),
                savedMessageId: null
            };

            saveConversation();
        }

        const pending = state.pendingMessage;

        const body = {
            conversation_id: state.conversationId,
            request_id: pending.requestId,
            content: pending.content
        };

        const pageSource = getPageSource();

        if (pageSource) {
            body.page_source = pageSource;
        }

        const options = {};

        if (state.identityType === "visitor") {
            options.visitorToken = state.visitorToken;
        }

        const result = await apiRequest(
            "send_message",
            body,
            options
        );

        if (
            result.ok !== true ||
            !result.message_id
        ) {
            throw new Error("MESSAGE_SEND_FAILED");
        }

       
        // رسالة العميل محفوظة في الخادم.
        pending.savedMessageId = result.message_id;
        saveConversation();

        // عرض رسالة العميل مرة واحدة فقط حتى عند إعادة المحاولة.
        if (!hasRenderedMessage(result.message_id)) {
            const customerMessage = {
                id: result.message_id,
                content: result.content,
                created_at: result.created_at,
                sender_type: result.sender_type,
                message_type: result.message_type,
                sequence_number: result.sequence_number
            };

            state.messages.push(customerMessage);
            renderMessage(customerMessage);
        }

        const status = result.assistant_status;
        const assistantMessage = result.assistant_message;

        if (
            status === "completed" &&
            assistantMessage &&
            assistantMessage.sender_type === "assistant" &&
            typeof assistantMessage.content === "string" &&
            assistantMessage.content.trim()
        ) {
            if (!hasRenderedMessage(assistantMessage.message_id)) {
                const normalizedAssistantMessage = {
                    id: assistantMessage.message_id,
                    content: assistantMessage.content,
                    created_at: assistantMessage.created_at,
                    sender_type: "assistant",
                    message_type: assistantMessage.message_type,
                    sequence_number: assistantMessage.sequence_number
                };

                state.messages.push(normalizedAssistantMessage);
                renderMessage(normalizedAssistantMessage);
            }

            state.pendingMessage = null;
            saveConversation();

            renderHandoffSuggestion(result.assistant_handoff);

            return result;
        }

        if (status === "not_configured" || status === undefined) {
            // المساعد غير مفعّل في الخادم: الرسالة محفوظة فقط.
            state.pendingMessage = null;
            saveConversation();

            return result;
        }

        const assistantError = result.assistant_error || {};
        const retryable =
            assistantError.retryable === true ||
            status === "in_progress" ||
            status === "rate_limited";

        if (!retryable) {
            state.pendingMessage = null;
            saveConversation();
        }

        renderHandoffSuggestion(result.assistant_handoff);

        const exception = new Error(
            status === "in_progress"
                ? "ASSISTANT_REPLY_IN_PROGRESS"
                : status === "rate_limited"
                    ? "ASSISTANT_RATE_LIMITED"
                    : "ASSISTANT_REPLY_UNAVAILABLE"
        );

        exception.customerMessage =
            typeof assistantError.message === "string"
                ? assistantError.message
                : null;
        exception.retryable = retryable;
        exception.messageSaved = true;

        throw exception;
    }

    /* =====================================================
       11. إلغاء وصول الزائر
    ===================================================== */

    async function revokeVisitorAccess() {
        if (
            state.identityType !== "visitor" ||
            !state.conversationId ||
            !state.visitorToken
        ) {
            throw new Error("VISITOR_CONVERSATION_REQUIRED");
        }

        const result = await apiRequest(
            "revoke_visitor_access",
            {
                conversation_id: state.conversationId,
                request_id: createRequestId()
            },
            {
                visitorToken: state.visitorToken
            }
        );

        if (result.ok !== true || result.revoked !== true) {
            throw new Error("VISITOR_REVOCATION_FAILED");
        }

        removeStorage(CONFIG.visitorStorageKey);

        clearConversationState();

        showNotice(
            "تم إلغاء رمز الوصول للمحادثة. لن يمكن استرجاعها باستخدام هذا الرمز.",
            "success"
        );

        setConnectionStatus(
            "connected",
            "تم إلغاء وصول المحادثة السابقة"
        );

        return true;
    }

    function initializeRevokeButton() {
        const header = state.elements.workspaceHeader;

        if (!header || header.querySelector("#aiRevokeAccess")) {
            return;
        }

        const button = createElement(
            "button",
            "ai-revoke-button",
            "إلغاء وصول الزائر"
        );

        button.type = "button";
        button.id = "aiRevokeAccess";
        button.hidden = true;

        button.addEventListener("click", async () => {
            const confirmed = window.confirm(
                "هل تريد إلغاء الوصول إلى هذه المحادثة؟ لن يمكن استخدام رمزها مرة أخرى."
            );

            if (!confirmed) {
                return;
            }

            button.disabled = true;

            try {
                await revokeVisitorAccess();
            } catch (error) {
                handleError(error);
            } finally {
                button.disabled = false;
                updateRevokeButton();
            }
        });

        header.appendChild(button);
    }

    function updateRevokeButton() {
        const button = document.getElementById("aiRevokeAccess");

        if (!button) {
            return;
        }

        button.hidden = !(
            state.identityType === "visitor" &&
            state.conversationId &&
            state.visitorToken
        );
    }

    /* =====================================================
       12. معالجة الأخطاء
    ===================================================== */

    function getArabicErrorMessage(error) {
        const code = error?.message || "";

        const messages = {
            SUPABASE_CLIENT_NOT_READY:
                "تعذر تهيئة اتصال المتجر. يرجى تحديث الصفحة والمحاولة مرة أخرى.",

            AUTH_SESSION_NOT_READY:
                "لم تكتمل جلسة تسجيل الدخول. يرجى المحاولة مرة أخرى.",

            INVALID_SERVER_RESPONSE:
                "وصل رد غير مفهوم من الخادم. حاول مرة أخرى.",

            CONVERSATION_START_FAILED:
                "تعذر بدء المحادثة. لم يتم فقدان رسالتك.",

            VISITOR_TOKEN_EXPIRED:
                "انتهت صلاحية رمز المحادثة. ابدأ محادثة جديدة.",

            INVALID_VISITOR_TOKEN_RESPONSE:
                "تعذر التحقق من رمز المحادثة.",

            HISTORY_LOAD_FAILED:
                "تعذر تحميل سجل المحادثة.",

            MESSAGE_SEND_FAILED:
                "لم نتأكد من حفظ الرسالة. يمكنك إعادة المحاولة.",

            MESSAGE_TOO_LONG:
                "الرسالة أطول من الحد المسموح به.",

            VISITOR_CONVERSATION_REQUIRED:
             "لا توجد محادثة زائر قابلة للإلغاء.",

            VISITOR_REVOCATION_FAILED:
             "تعذر إلغاء الوصول حالياً.",

            ASSISTANT_REPLY_UNAVAILABLE:
             "تم حفظ رسالتك، لكن تعذر تجهيز رد المساعد حالياً. أعد المحاولة، ولن تتكرر رسالتك.",
        
            PENDING_MESSAGE_RETRY_REQUIRED:
             "لديك رسالة سابقة لم يتأكد حفظها. أعد إرسال نصها السابق أولاً حتى لا تتكرر الرسائل.",

            ASSISTANT_REPLY_IN_PROGRESS:
             "رد المساعد قيد التجهيز. انتظر قليلاً ثم أعد الإرسال بالنص نفسه.",

            ASSISTANT_RATE_LIMITED:
             "تم بلوغ الحد المؤقت لردود المساعد. يرجى المحاولة بعد قليل.",

            REQUEST_TIMEOUT:
             "استغرق الطلب وقتاً أطول من المعتاد. أعد الإرسال بالنص نفسه ولن تتكرر رسالتك.",

            NETWORK_ERROR:
             "تعذر الاتصال بالخدمة. تحقق من الاتصال ثم أعد المحاولة بالنص نفسه."
            };

            if (
                code === "ASSISTANT_REPLY_UNAVAILABLE" &&
                typeof error?.customerMessage === "string" &&
                error.customerMessage.trim()
            ) {
                return error.customerMessage.trim();
            }

            if (messages[code]) {
            return messages[code];
        }

        if (error?.status === 401) {
            return "انتهت جلسة الدخول أو تعذر التحقق منها.";
        }

        if (error?.status === 403) {
            return "تم رفض الوصول إلى المحادثة. قد يكون رمزها منتهياً أو ملغياً.";
        }

        if (error?.status === 429) {
            return "تم تجاوز الحد المسموح للطلبات مؤقتاً. انتظر قليلاً ثم حاول.";
        }

        if (error?.status >= 500) {
            return "الخدمة غير متاحة مؤقتاً. حاول مرة أخرى لاحقاً.";
        }

        return "حدث خطأ أثناء تنفيذ الطلب. يرجى المحاولة مرة أخرى.";
    }

    function handleError(error) {
        state.lastError = error;

        console.error(
            "IBR AI Request Error:",
            error?.message || "UNKNOWN_ERROR"
        );

        showNotice(
            getArabicErrorMessage(error),
            "warning"
        );

        if (
            error?.status === 403 &&
            state.identityType === "visitor"
        ) {
            setConnectionStatus(
                "error",
                "تعذر الوصول إلى المحادثة"
            );
        }

        updateRevokeButton();
    }

    /* =====================================================
       13. إدخال الرسائل
    ===================================================== */

    function updateCharacterCount() {
        const input = state.elements.messageInput;
        const counter = state.elements.characterCount;
        const button = state.elements.sendButton;

        if (!input) {
            return;
        }

        const length = input.value.length;

        if (counter) {
            counter.textContent =
                length + " / " + CONFIG.maxMessageLength;
        }

        if (button) {
            button.disabled =
                state.isSending ||
                !input.value.trim() ||
                length > CONFIG.maxMessageLength;
        }
    }

    function resizeMessageInput() {
        const input = state.elements.messageInput;

        if (!input) {
            return;
        }

        input.style.height = "auto";

        input.style.height =
            Math.min(input.scrollHeight, 150) + "px";
    }

    function initializeMessageInput() {
        const input = state.elements.messageInput;
        const form = state.elements.messageForm;

        if (!input || !form) {
            return;
        }

        input.addEventListener("input", () => {
            updateCharacterCount();
            resizeMessageInput();
        });

        input.addEventListener("keydown", event => {
            if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.isComposing
            ) {
                event.preventDefault();

                if (!state.isSending && input.value.trim()) {
                    form.requestSubmit();
                }
            }
        });

        updateCharacterCount();
        resizeMessageInput();
    }

    async function handleMessageSubmit(event) {
        event.preventDefault();

        const input = state.elements.messageInput;

        if (!input || state.isSending) {
            return;
        }

        const content = input.value.trim();

        if (!content) {
            return;
        }

        if (content.length > CONFIG.maxMessageLength) {
            showNotice(
                "تجاوزت الرسالة الحد الأقصى المسموح به.",
                "warning"
            );
            return;
        }

        hideNotice();
        setSendingState(true);

        const typingIndicator = showTypingIndicator();

        try {
            const result = await sendMessage(content);

            if (typingIndicator) {
                typingIndicator.remove();
            }

            input.value = "";
            input.style.height = "auto";

            updateCharacterCount();

            

            if (result?.assistant_status === "completed") {
                hideNotice();
            } else if (result?.assistant_status === "not_configured") {
                showNotice(
                    "تم استلام رسالتك وحفظها. خدمة الرد الآلي الذكي لم تُفعّل بعد.",
                    "info"
                );
            }

        } catch (error) {
            if (typingIndicator) {
                typingIndicator.remove();
            }

            handleError(error);

            // الرسالة محفوظة ولا جدوى من إعادة المحاولة: نفرغ حقل الكتابة.
            // في غير ذلك نحتفظ بالنص ليعيد العميل المحاولة بنفس request_id.
            if (error?.messageSaved === true && error?.retryable !== true) {
                input.value = "";
                input.style.height = "auto";
            }
        } finally {
            setSendingState(false);
            updateCharacterCount();
            updateRevokeButton();
        }
    }

    function initializeMessageForm() {
        const form = state.elements.messageForm;

        if (!form) {
            return;
        }

        form.addEventListener(
            "submit",
            handleMessageSubmit
        );
    }

    /* =====================================================
       14. بطاقات الخدمات
    ===================================================== */

    function initializeServiceCards() {
        const cards = state.elements.serviceCards;

        if (!cards) {
            return;
        }

        cards.forEach(card => {
            card.addEventListener("click", () => {
                const prompt = card.dataset.prompt;

                const input = state.elements.messageInput;

                if (!prompt || !input) {
                    return;
                }

                input.value = prompt;

                updateCharacterCount();
                resizeMessageInput();

                input.focus();
            });
        });
    }

    /* =====================================================
       15. قائمة الجوال
    ===================================================== */

    function initializeMobileMenu() {
        const toggle = state.elements.menuToggle;
        const navigation = state.elements.mobileNavigation;

        if (!toggle || !navigation) {
            return;
        }

        toggle.addEventListener("click", () => {
            const isOpen =
                toggle.getAttribute("aria-expanded") === "true";

            toggle.setAttribute(
                "aria-expanded",
                String(!isOpen)
            );

            navigation.classList.toggle(
                "active",
                !isOpen
            );

            toggle.setAttribute(
                "aria-label",
                isOpen ? "فتح القائمة" : "إغلاق القائمة"
            );

            const icon = toggle.querySelector("i");

            if (icon) {
                icon.classList.toggle("fa-bars", isOpen);
                icon.classList.toggle("fa-xmark", !isOpen);
            }
        });
    }

    /* =====================================================
       16. السنة الحالية
    ===================================================== */

    function initializeCurrentYear() {
        const element = state.elements.currentYear;

        if (element) {
            element.textContent =
                String(new Date().getFullYear());
        }
    }

    /* =====================================================
       17. تشغيل المساعد
    ===================================================== */

    async function initialize() {
        if (state.initialized) {
            return;
        }

        state.initialized = true;

        initializeElements();
        initializeProductContext();

        initializeMobileMenu();
        initializeMessageInput();
        initializeMessageForm();
        initializeServiceCards();
        initializeCurrentYear();
        initializeRevokeButton();

        setConnectionStatus(
            "connecting",
            "جارٍ تهيئة الاتصال"
        );

        try {
            await initializeAuthentication();

            updateConnectionMessage();

            if (state.conversationId) {
                try {
                    await loadHistory();
                } catch (error) {
                    handleError(error);
                }
            }

            updateRevokeButton();

            if (
                state.identityType === "visitor" &&
                state.conversationId &&
                !state.visitorToken
            ) {
                showNotice(
                    "تعذر العثور على رمز الوصول المحلي لهذه المحادثة. لا يمكن استرجاعها دون الرمز.",
                    "warning"
                );
            }

        } catch (error) {
            handleError(error);

            setConnectionStatus(
                "error",
                "تعذر تهيئة المساعد"
            );
        }
    }

    /* =====================================================
       18. واجهة عامة للاختبار والتشخيص
    ===================================================== */

    window.IBRAI = Object.freeze({
        version: CONFIG.version,

        initialize,

        getState() {
            return {
                initialized: state.initialized,
                authReady: state.authReady,
                identityType: state.identityType,
                conversationId: state.conversationId,
                hasVisitorToken: Boolean(state.visitorToken),
                tokenExpiresAt: state.tokenExpiresAt,
                messageCount: state.messages.length,
                isSending: state.isSending,
                isConnected: state.isConnected
            };
        },

        loadHistory,

        revokeVisitorAccess
    });

    /* =====================================================
       19. التشغيل التلقائي
    ===================================================== */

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
