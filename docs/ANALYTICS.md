# Google Analytics 4 y Tag Manager: embudo de ventas

Embudo que medimos (por marca):

| Paso | Evento | Quién lo manda | Cuándo |
|---|---|---|---|
| Visitas | `page_view` | La etiqueta de Google (GA4) dentro de GTM | Cada página, también al navegar dentro de la tienda (medición mejorada: «cambios de página según el historial») |
| Ver producto | `view_item` | Navegador → dataLayer | Al abrir la ficha de un producto (una vez por producto) |
| Agregar al carrito | `add_to_cart` | Navegador → dataLayer | Botón «Agregar al carrito» y «+» en el carrito |
| Quitar del carrito | `remove_from_cart` | Navegador → dataLayer | «−» y «Quitar» en el carrito |
| Ver una lista | `view_item_list` | Navegador → dataLayer | /tienda y cada página de línea (/tienda/<línea>), una vez por lista |
| Ver carrito | `view_cart` | Navegador → dataLayer | Página /carrito y al abrir el carrito lateral desde el ícono (no cuando se abre solo al agregar) |
| Inicio de compra | `begin_checkout` | Navegador → dataLayer | Al entrar a /checkout con carrito lleno |
| Pedido registrado | `add_payment_info` | Navegador → dataLayer | Al confirmar el pedido (Yape o tarjeta). **No es una venta.** |
| **Venta confirmada** | `purchase` | **Servidor → GA4 directo** (Measurement Protocol) | Cuando el pago queda confirmado: Yape cuando el equipo marca «Pago recibido» en Pedidos; tarjeta cuando Culqi cobra |
| Devolución | `refund` | **Servidor → GA4 directo** | Pedido ya contado como compra que pasa a Cancelado o Devuelto (una sola vez, `orders.ga_refund_at`, migración 0027) |
| Mensaje de Contacto | `generate_lead` | Navegador → dataLayer | Al enviar el formulario de Contacto |
| Clic en WhatsApp | `whatsapp_click` | Navegador → dataLayer | Pie de página, Contacto y confirmación del pedido. **No es una venta.** |

Código: `src/lib/analytics.ts` (módulo único de seguimiento), `src/lib/gaMeasure.ts` (cookies y armado de `purchase`),
`src/lib/gaPurchase.ts` (envío desde el servidor), `src/components/WhatsAppLink.tsx`.

## Por qué la venta va desde el servidor

Con Yape el cliente paga *después* de registrar el pedido, y quien confirma el pago es el equipo en el admin, no el
navegador del cliente. Si la tienda mandara `purchase` al registrar el pedido, los Yape que nunca se pagan se contarían
como ingresos (y Google Ads optimizaría hacia pedidos que no se pagan).

Por eso:

1. Al crear el pedido, la tienda guarda en `orders.ga_visit` el identificador anónimo de Analytics (cookie `_ga`) y la
   visita (cookie `_ga_<ID>`). No es un dato personal.
2. Cuando `payment_status` pasa a `paid`, el cron de avisos (cada minuto, `/api/alerts/dispatch`) manda `purchase` a GA4
   con ese mismo `client_id` y `session_id`, así la venta queda unida a la visita y a su origen (Instagram, Google, anuncios…).
3. `orders.ga_purchase_at` se marca antes de mandar: **cada pedido se manda una sola vez**, aunque el cliente recargue la
   confirmación, la vuelva a abrir, o el equipo cambie el estado varias veces. Si la red falla, se libera y se reintenta.
4. No se mandan pedidos por confirmar, fallidos, devueltos ni cancelados, ni mensajes de Contacto.

Requisitos por marca (Admin › SEO › Avanzado):

- **ID de medición** `G-…` (aunque Analytics se cargue desde Tag Manager: el servidor lo necesita). Debe ser el mismo de
  la etiqueta de Google en GTM.
- **Secreto de la API de Measurement Protocol**: Analytics › Administrar › Flujos de datos › tu web › «Secretos de la API
  de Measurement Protocol» › Crear. Se guarda en `analytics_secrets` (solo lo lee el servidor).
- Migración `supabase/migrations/0021_ga_purchase.sql` aplicada.
- `SUPABASE_SECRET_KEY` y el cron de avisos funcionando (ver `ALERTAS.md`).

## Ejemplos reales del dataLayer

Antes de cada evento con productos, la tienda empuja `{ ecommerce: null }` para que no se arrastren datos.

```js
// view_item
{ event: "view_item", ecommerce: { currency: "PEN", value: 29, items: [
  { item_id: "mystery-squish", item_name: "Mystery Squish", item_category: "Squishies" /* ejemplo */, price: 29, quantity: 1 } ] } }

// add_to_cart / remove_from_cart (cantidad que entra o sale)
{ event: "add_to_cart", ecommerce: { currency: "PEN", value: 29, items: [
  { item_id: "mystery-squish", item_name: "Mystery Squish", item_category: "Squishies" /* ejemplo */, price: 29, quantity: 1 } ] } }

// view_cart / begin_checkout (todo el carrito; con campaña vigente lleva discount y promotion_name)
{ event: "begin_checkout", ecommerce: { currency: "PEN", value: 98, items: [
  { item_id: "mystery-squish", item_name: "Mystery Squish", item_category: "Squishies" /* ejemplo */, price: 29, quantity: 1, index: 0 },
  { item_id: "the-squish-box", item_name: "The Squish Box", item_category: "Cajas", item_variant: "Grande",
    price: 59, quantity: 1, discount: 10, promotion_name: "Navidad", index: 1 } ] } }

// add_payment_info (pedido registrado; NO es venta)
{ event: "add_payment_info", ecommerce: { currency: "PEN", value: 98, payment_type: "yape", items: [ … ] } }

// whatsapp_click (sin ecommerce)
{ event: "whatsapp_click", link_location: "confirmacion", inquiry_type: "pago_yape", page_path: "/pedido/0007" }
```

`link_location`: `pie_iconos`, `pie_contacto`, `contacto_boton`, `contacto_datos`, `confirmacion`.
`inquiry_type`: `general` (pie y Contacto), `pago_yape` (enviar captura), `pedido` (consulta sobre un pedido pagado).
Hoy no hay botones de WhatsApp en fichas de producto ni de cumpleaños/cotización: esas consultas van por el formulario
de Contacto (`generate_lead` con `reason`).

`purchase` (lo manda el servidor, no pasa por GTM):

```json
{ "client_id": "123456789.1764550000",
  "events": [{ "name": "purchase", "params": {
    "transaction_id": "0007", "currency": "PEN", "value": 224.5, "shipping": 10, "payment_type": "yape",
    "session_id": "1764551234", "engagement_time_msec": 1,
    "items": [{ "item_id": "the-squish-box", "item_name": "The Squish Box", "item_category": "Cajas",
                "item_variant": "Grande", "price": 59, "quantity": 2, "discount": 10, "promotion_name": "Navidad", "index": 0 }] } }] }
```

`value` = productos después de descuentos, sin delivery. Los precios ya incluyen IGV, así que no va `tax`.
No hay cupones en la tienda, así que no va `coupon`.

## Configuración en Google Tag Manager

Ya debe existir la **etiqueta de Google** (GA4) con el ID `G-…` y activador «Initialization - All Pages» o «All Pages».
No la dupliques. Luego:

1. **Variables › Variables definidas por el usuario › Nueva › Variable de capa de datos**, una por parámetro de WhatsApp:
   `link_location`, `inquiry_type`, `page_path` (versión 2).
2. **Activadores › Nuevo › Evento personalizado**:
   - «Ecommerce tienda»: nombre del evento `^(view_item_list|view_item|add_to_cart|remove_from_cart|view_cart|begin_checkout|add_payment_info)$`,
     marcar «Usar coincidencia de expresiones regulares».
   - «WhatsApp»: nombre del evento `whatsapp_click`.
   - «Contacto»: nombre del evento `generate_lead`.
3. **Etiquetas › Nueva › Google Analytics › Evento de GA4**:
   - «GA4 · Ecommerce»: ID de medición `G-…` (o la etiqueta de Google), nombre del evento `{{Event}}`,
     Configuración avanzada › **Enviar datos de comercio electrónico** › Origen de datos: **Capa de datos**.
     Activador: «Ecommerce tienda».
   - «GA4 · WhatsApp»: nombre del evento `whatsapp_click`, parámetros `link_location` = `{{link_location}}`,
     `inquiry_type` = `{{inquiry_type}}`, `page_path` = `{{page_path}}`. Activador: «WhatsApp».
   - «GA4 · Contacto»: nombre del evento `generate_lead`. Activador: «Contacto».
4. **No** crees etiqueta para `purchase`: la manda el servidor. Si la creas, se contaría doble.
5. Vista previa (Tag Assistant), revisa, y **Enviar › Publicar**.

En Analytics: Administrar › Definiciones personalizadas › crear dimensiones de evento `link_location` e `inquiry_type`
para verlas en los informes. `purchase` ya es evento clave; si quieres, marca también `whatsapp_click` y `generate_lead`.

## Google Ads: conversión de compra

La compra **no pasa por Tag Manager** (la manda el servidor), así que una etiqueta «Seguimiento de conversiones de
Google Ads» con activador `purchase` en GTM **nunca se dispara**. Si existe, bórrala (o pausa su activador) y usa la
compra de Analytics, que Google Ads sí recibe: Analytics incluye los eventos de Measurement Protocol en lo que exporta a
las cuentas de Ads vinculadas.

1. **Analytics › Administrar › Vinculaciones de productos › Google Ads**: vincula la cuenta de Ads de la marca.
2. **Google Ads › Objetivos › Conversiones › Nueva acción de conversión › Importar › Google Analytics 4 (web)**:
   elige `purchase`. Usa el valor de la conversión que viene de Analytics (moneda PEN).
3. Deja esa conversión como **principal** (la que optimiza las campañas). Si hay otra de compra, ponla como secundaria
   para no contar dos veces.
4. La etiqueta de Google con el ID `AW-…` en GTM se queda: sirve para remarketing y para medir el clic del anuncio.

Las conversiones importadas desde Analytics aparecen en Ads con algunas horas de retraso. No crees otra conversión
de compra dentro de GTM.

Desde la migración `0026_ad_click.sql`, el pedido guarda también el código del clic en el anuncio (`gclid`, o
`gbraid`/`wbraid` en iPhone) en `orders.ga_visit`, aunque Analytics esté bloqueado. La tienda lo toma del link al
entrar y lo recuerda 90 días en el navegador. Sirve para subir más adelante las ventas confirmadas a Google Ads
(conversiones sin conexión); hoy no se manda solo.

## Validación

**Tag Assistant (tagassistant.google.com)** con la tienda:

1. Abre un producto → `view_item` con 1 ítem. Agrega → `add_to_cart`. «−» o «Quitar» → `remove_from_cart`.
2. Abre el carrito → `view_cart`. Finalizar compra → `begin_checkout`. Confirmar pedido con Yape → `add_payment_info`.
3. En la confirmación toca «Enviar captura por WhatsApp» → `whatsapp_click` con `confirmacion` / `pago_yape`.
4. En cada evento, la pestaña «Capa de datos» debe mostrar `ecommerce: null` justo antes. **No debe aparecer `purchase`.**

**GA4 › Administrar › DebugView**: los eventos del navegador aparecen si Tag Assistant está conectado.
`purchase` del servidor no aparece en DebugView (Measurement Protocol no lo marca como depuración); revísalo en
**Informes › Tiempo real** (o al día siguiente en Monetización › Comercio electrónico), buscando el `transaction_id`.

**Que la venta no se duplique:**

1. Haz un pedido de prueba con Yape. En Tiempo real **no** debe haber `purchase`.
2. En Admin › Pedidos marca «Pago recibido». En 1–2 minutos aparece **un** `purchase` con el código del pedido.
3. Recarga la confirmación, vuelve a abrirla, cambia el estado del pedido varias veces: no aparece otro `purchase`.
4. En la base: `select number, ga_visit, ga_purchase_at from orders order by created_at desc limit 5;`
   `ga_purchase_at` tiene fecha solo en pedidos pagados que ya se mandaron.
5. Un pedido que queda «por confirmar» o se cancela nunca recibe `ga_purchase_at`.

Pruebas automáticas: `npm test` (`scripts/test-ga.mts`: cookies y armado de `purchase`).

## Limitaciones

- La venta aparece en Analytics hasta ~1 minuto después de confirmarse (lo que tarda el cron).
- Si el cliente bloquea las cookies de Analytics, la venta se cuenta igual, pero sin origen (sale como «sin asignar»).
- Ventas confirmadas más de 14 días después del pedido no se mandan (Analytics las pondría en la fecha de hoy).
- Devoluciones (`refund`) no se mandan todavía.
- Sin banner de cookies ni Consent Mode: Perú (Ley 29733) no exige consentimiento previo para estadísticas, y
  Privacidad ya lo avisa. Si se activa remarketing o Google Ads con audiencias, conviene agregar Consent Mode.
- Las ventas manuales (Admin › Ventas) no se mandan a Analytics: no vienen de una visita a la web.
