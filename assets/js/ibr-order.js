
(() => {
    "use strict";

    const CART_KEY = "ibr-cart";

    const elements = {};

    function getElement(id) {
        return document.getElementById(id);
    }

    function money(value) {
        const number = Number(value);

        if (!Number.isFinite(number)) {
            return "—";
        }

        if (window.IBR && typeof window.IBR.money === "function") {
            return window.IBR.money(number);
        }

        return new Intl.NumberFormat("ar-SA", {
            style: "currency",
            currency: "SAR",
            maximumFractionDigits: 2
        }).format(number);
    }

    function readCart() {
        try {
            const raw = localStorage.getItem(CART_KEY);

            if (!raw) {
                return [];
            }

            const parsed = JSON.parse(raw);

            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            console.error("IBR order: cart read error", error);
            throw new Error("تعذر قراءة محتويات السلة. يرجى العودة إلى السلة.");
        }
    }

    function getProductPricing(product) {
        if (
            window.IBR &&
            typeof window.IBR.getProductPricing === "function"
        ) {
            const pricing = window.IBR.getProductPricing(product);

            if (pricing && Number.isFinite(Number(pricing.finalPrice))) {
                return {
                    basePrice: Number(pricing.basePrice),
                    finalPrice: Number(pricing.finalPrice)
                };
            }
        }

        const price = Number(product.price);

        if (!Number.isFinite(price) || price < 0) {
            return {
                basePrice: null,
                finalPrice: null
            };
        }

        return {
            basePrice: price,
            finalPrice: price
        };
    }

    function getProductImage(product) {
        return (
            product.image ||
            product.image_url ||
            product.primary_image ||
            ""
        );
    }

    function showError(message) {
        elements.error.textContent = message;
        elements.error.hidden = false;
    }

    function hideError() {
        elements.error.textContent = "";
        elements.error.hidden = true;
    }

    function createItemElement(product, quantity, pricing) {
        const item = document.createElement("article");
        item.className = "order-item";

        const imageBox = document.createElement("div");
        imageBox.className = "order-item-image";

        const imageUrl = getProductImage(product);

        if (imageUrl) {
            const image = document.createElement("img");
            image.src = imageUrl;
            image.alt = product.name || "منتج";
            image.loading = "lazy";

            image.onerror = () => {
                image.remove();
            };

            imageBox.appendChild(image);
        }

        const info = document.createElement("div");

        const name = document.createElement("h3");
        name.className = "order-item-name";
        name.textContent = product.name || "منتج";

        const qty = document.createElement("p");
        qty.className = "order-item-quantity";
        qty.textContent = "الكمية: " + quantity;

        info.appendChild(name);
        info.appendChild(qty);

        const priceBox = document.createElement("div");
        priceBox.className = "order-item-price";

        if (pricing.finalPrice === null) {
            priceBox.textContent = "السعر يحدد حسب تفاصيل المنتج";
        } else {
            if (pricing.basePrice > pricing.finalPrice) {
                const oldPrice = document.createElement("span");
                oldPrice.className = "order-item-old-price";
                oldPrice.textContent = money(pricing.basePrice);
                priceBox.appendChild(oldPrice);
            }

            const currentPrice = document.createElement("span");
            currentPrice.textContent = money(pricing.finalPrice * quantity);
            priceBox.appendChild(currentPrice);
        }

        item.appendChild(imageBox);
        item.appendChild(info);
        item.appendChild(priceBox);

        return item;
    }

    function renderOrder(cart, products) {
        elements.items.replaceChildren();

        let subtotal = 0;
        let finalTotal = 0;
        let hasUnknownPrice = false;

        const productMap = new Map(
            products.map(product => [String(product.id), product])
        );

        for (const cartItem of cart) {
            const product = productMap.get(String(cartItem.id));

            if (!product) {
                showError(
                    "تعذر العثور على أحد منتجات السلة. ارجع إلى السلة وحدّث محتوياتها قبل إتمام الطلب."
                );
                elements.submit.disabled = true;
                return;
            }

            const quantity = Number(cartItem.qty);

            if (
                !Number.isInteger(quantity) ||
                quantity < 1 ||
                quantity > 100
            ) {
                showError(
                    "توجد كمية غير صحيحة لأحد المنتجات. يرجى مراجعة السلة."
                );
                elements.submit.disabled = true;
                return;
            }

            const pricing = getProductPricing(product);

            if (
                pricing.basePrice === null ||
                pricing.finalPrice === null
            ) {
                hasUnknownPrice = true;
            } else {
                subtotal += pricing.basePrice * quantity;
                finalTotal += pricing.finalPrice * quantity;
            }

            elements.items.appendChild(
                createItemElement(product, quantity, pricing)
            );
        }

        if (hasUnknownPrice) {
            elements.totals.hidden = true;
        } else {
            const discount = Math.max(0, subtotal - finalTotal);

            elements.subtotal.textContent = money(subtotal);
            elements.finalTotal.textContent = money(finalTotal);
            elements.discount.textContent = "− " + money(discount);

            elements.discountRow.hidden = discount <= 0;
            elements.totals.hidden = false;
        }

        elements.loading.hidden = true;
        elements.empty.hidden = true;
        elements.error.hidden = true;
        elements.submit.disabled = false;
    }

    function showEmptyCart() {
        elements.loading.hidden = true;
        elements.empty.hidden = false;
        elements.items.replaceChildren();
        elements.totals.hidden = true;
        elements.submit.disabled = true;
    }

    async function initialize() {
        elements.loading = getElement("order-loading");
        elements.error = getElement("order-error");
        elements.empty = getElement("order-empty");
        elements.items = getElement("order-items");
        elements.totals = getElement("order-totals");
        elements.subtotal = getElement("order-subtotal");
        elements.discount = getElement("order-discount");
        elements.discountRow = getElement("order-discount-row");
        elements.finalTotal = getElement("order-final-total");
        elements.submit = getElement("order-submit");

        const form = getElement("checkout-form");

        if (!form || !elements.submit) {
            console.error("IBR order: checkout form not found.");
            return;
        }

        try {
            const cart = readCart();

            if (!cart.length) {
                showEmptyCart();
                return;
            }

            if (
                !window.IBR ||
                typeof window.IBR.loadProducts !== "function" ||
                typeof window.IBR.products !== "function"
            ) {
                throw new Error(
                    "تعذر تحميل نظام المتجر. يرجى تحديث الصفحة والمحاولة مرة أخرى."
                );
            }

            await window.IBR.loadProducts();

            const products = window.IBR.products();

            if (!Array.isArray(products) || !products.length) {
                throw new Error(
                    "لم نتمكن من تحميل المنتجات. يرجى تحديث الصفحة."
                );
            }

            renderOrder(cart, products);

        } catch (error) {
            console.error("IBR order initialization error:", error);

            elements.loading.hidden = true;
            showError(
                error.message ||
                "حدث خطأ أثناء تحميل الطلب. يرجى تحديث الصفحة."
            );

            elements.submit.disabled = true;
        }
    }

    document.addEventListener("DOMContentLoaded", initialize);

})();
