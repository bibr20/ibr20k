
(function () {
    "use strict";

    const CART_KEY = "ibr-cart";
    const PRODUCTS_KEY = "ibr-products";
    const CONTEXT_KEY = "ibr20_ai_cart_context_v1";

    function readArray(key) {
        try {
            const value = JSON.parse(
                localStorage.getItem(key) || "[]"
            );

            return Array.isArray(value) ? value : [];
        } catch {
            return [];
        }
    }

    function getCurrentPrice(product) {
        const base = Number(product.price || 0);
        const mode = product.price_mode || "fixed";

        if (mode === "quote") {
            return {
                mode: "quote",
                value: null
            };
        }

        if (!Number.isFinite(base) || base <= 0) {
            return {
                mode,
                value: null
            };
        }

        const enabled = [
            true, 1, "1", "true", "yes"
        ].includes(
            typeof product.discount_enabled === "string"
                ? product.discount_enabled.toLowerCase().trim()
                : product.discount_enabled
        );

        if (
            !enabled ||
            !["percentage", "fixed"].includes(product.discount_type)
        ) {
            return { mode, value: base };
        }

        const now = Date.now();
        const start = product.discount_starts_at
            ? Date.parse(product.discount_starts_at)
            : null;
        const end = product.discount_ends_at
            ? Date.parse(product.discount_ends_at)
            : null;

        if (
            (start !== null && (!Number.isFinite(start) || now < start)) ||
            (end !== null && (!Number.isFinite(end) || now > end))
        ) {
            return { mode, value: base };
        }

        const discount = Number(product.discount_value || 0);

        if (!Number.isFinite(discount) || discount <= 0) {
            return { mode, value: base };
        }

        const amount = product.discount_type === "percentage"
            ? base * Math.min(100, discount) / 100
            : discount;

        return {
            mode,
            value: Math.max(0, Math.round((base - amount) * 100) / 100)
        };
    }

    function prepareCartContext() {
        const cart = readArray(CART_KEY);
        const products = readArray(PRODUCTS_KEY);

        const items = cart.slice(0, 30).map(item => {
            const product = products.find(
                p => String(p.id) === String(item.id)
            );

            if (!product || !product.id) return null;

            const quantity = Math.max(
                1,
                Math.min(999, Math.floor(Number(item.qty || 1)))
            );

            const pricing = getCurrentPrice(product);

            return {
                id: String(product.id),
                name: String(product.name || "").slice(0, 150),
                image: String(product.image || ""),
                quantity,
                price: pricing.value,
                price_mode: pricing.mode
            };
      
        }).filter(Boolean);

        const context = {
            source: "cart",
            items,
            createdAt: Date.now()
        };

        try {
            sessionStorage.setItem(
                CONTEXT_KEY,
                JSON.stringify(context)
            );
        } catch (error) {
            console.warn(
                "تعذر تجهيز سياق السلة لمساعد IBR:",
                error
            );
        }
    }

    document.addEventListener("click", function (event) {
        const link = event.target.closest(
            'a[href*="ibr-ai.html?source=cart"]'
        );

        if (!link) return;

        prepareCartContext();
    });
})();
