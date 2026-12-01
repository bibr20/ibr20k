
(function () {
    "use strict";

    const STORAGE_KEY = "ibr20_wishlist_v2";
    const CONTEXT_KEY = "ibr20_ai_wishlist_context_v1";

    function prepareWishlistContext() {
        try {
            const data = JSON.parse(
                localStorage.getItem(STORAGE_KEY) || "null"
            );

            const lists = Array.isArray(data?.lists)
                ? data.lists
                : [];

            const items = [];

            lists.forEach(list => {
                const products = Array.isArray(list.items)
                    ? list.items
                    : [];

                products.forEach(product => {
                    if (!product || !product.id) return;

                    items.push({
                        id: String(product.id),
                        name: String(product.name || "").slice(0, 150),
                        image: String(product.image || ""),
                        quantity: 1,
                        price: Number.isFinite(Number(product.price))
                            ? Number(product.price)
                            : null,
                        price_mode: "fixed",
                        category: String(product.category || ""),
                        sku: String(product.sku || ""),
                        list_name: String(list.name || "قائمتي المفضلة")
                    });
                });
            });

            const context = {
                source: "wishlist",
                items: items.slice(0, 30),
                createdAt: Date.now()
            };

            sessionStorage.setItem(
                CONTEXT_KEY,
                JSON.stringify(context)
            );

        } catch (error) {
            console.warn(
                "تعذر تجهيز سياق المفضلة لمساعد IBR:",
                error
            );
        }
    }

    document.addEventListener("click", function (event) {
        const target = event.target;

        if (!(target instanceof Element)) return;

        const link = target.closest(
            'a[href*="ibr-ai.html?source=wishlist"]'
        );

        if (!link) return;

        prepareWishlistContext();
    });
})();
