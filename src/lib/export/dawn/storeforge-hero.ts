/**
 * A small hero section added to the Dawn copy StoreForge builds. Dawn's own image banner needs
 * an image picked in the theme editor (files can't set one), so a freshly installed theme
 * would open with an empty grey box. This section shows the hero product's own main photo
 * next to the headline instead, so the homepage looks finished the moment the product exists.
 *
 * It only uses Dawn's base classes (page-width, button, color schemes, h0) plus a few scoped
 * rules, and falls back to a text-only layout until the product has a photo.
 */
export const HERO_SECTION_TYPE = "storeforge-hero";
export const HERO_SECTION_FILE = `sections/${HERO_SECTION_TYPE}.liquid`;

export const HERO_SECTION_SCHEMA = {
  name: "Product hero",
  tag: "section",
  class: "section",
  settings: [
    { type: "product", id: "product", label: "Product" },
    { type: "inline_richtext", id: "heading", label: "Heading", default: "Your headline" },
    { type: "inline_richtext", id: "text", label: "Text" },
    { type: "text", id: "button_label", label: "Button label", default: "Shop now" },
    {
      type: "url",
      id: "button_link",
      label: "Button link",
      info: "Leave empty to link to the product.",
    },
    {
      type: "select",
      id: "media_position",
      label: "Photo position on desktop",
      options: [
        { value: "right", label: "Right" },
        { value: "left", label: "Left" },
      ],
      default: "right",
    },
    { type: "color_scheme", id: "color_scheme", label: "Color scheme", default: "scheme-2" },
    {
      type: "range",
      id: "padding_top",
      min: 0,
      max: 100,
      step: 4,
      unit: "px",
      label: "Top padding",
      default: 48,
    },
    {
      type: "range",
      id: "padding_bottom",
      min: 0,
      max: 100,
      step: 4,
      unit: "px",
      label: "Bottom padding",
      default: 48,
    },
  ],
  presets: [{ name: "Product hero" }],
};

export const HERO_SECTION_LIQUID = `{%- liquid
  assign hero_product = section.settings.product
  assign hero_media = hero_product.featured_media
  assign hero_link = section.settings.button_link
  if hero_link == blank and hero_product != blank
    assign hero_link = hero_product.url
  endif
  if hero_link == blank
    assign hero_link = routes.all_products_collection_url
  endif
-%}

{%- style -%}
  .sf-hero-{{ section.id }} {
    padding-top: {{ section.settings.padding_top | times: 0.75 | round: 0 }}px;
    padding-bottom: {{ section.settings.padding_bottom | times: 0.75 | round: 0 }}px;
  }
  .sf-hero-{{ section.id }} .sf-hero__grid {
    display: grid;
    gap: 3rem;
    align-items: center;
  }
  .sf-hero-{{ section.id }} .sf-hero__content > * + * {
    margin-top: 2rem;
  }
  .sf-hero-{{ section.id }} .sf-hero__heading {
    margin: 0;
  }
  .sf-hero-{{ section.id }} .sf-hero__text {
    font-size: 1.8rem;
    line-height: 1.5;
    margin-bottom: 0;
  }
  .sf-hero-{{ section.id }} .sf-hero__media {
    display: block;
  }
  .sf-hero-{{ section.id }} .sf-hero__media img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: var(--media-radius);
  }
  @media screen and (min-width: 750px) {
    .sf-hero-{{ section.id }} {
      padding-top: {{ section.settings.padding_top }}px;
      padding-bottom: {{ section.settings.padding_bottom }}px;
    }
    .sf-hero-{{ section.id }} .sf-hero__grid--media {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 5rem;
    }
    .sf-hero-{{ section.id }} .sf-hero__grid--left .sf-hero__media {
      order: -1;
    }
    .sf-hero-{{ section.id }} .sf-hero__grid--text-only {
      max-width: 72rem;
      margin: 0 auto;
      text-align: center;
    }
  }
{%- endstyle -%}

<div class="color-{{ section.settings.color_scheme }} gradient">
  <div class="sf-hero-{{ section.id }} page-width">
    <div class="sf-hero__grid{% if hero_media != blank %} sf-hero__grid--media sf-hero__grid--{{ section.settings.media_position }}{% else %} sf-hero__grid--text-only{% endif %}">
      <div class="sf-hero__content">
        {%- if section.settings.heading != blank -%}
          <h1 class="sf-hero__heading h0">{{ section.settings.heading }}</h1>
        {%- endif -%}
        {%- if section.settings.text != blank -%}
          <p class="sf-hero__text">{{ section.settings.text }}</p>
        {%- endif -%}
        {%- if section.settings.button_label != blank -%}
          <a class="button button--primary" href="{{ hero_link }}">
            {{- section.settings.button_label | escape -}}
          </a>
        {%- endif -%}
      </div>
      {%- if hero_media != blank -%}
        <a class="sf-hero__media" href="{{ hero_product.url }}" aria-label="{{ hero_product.title | escape }}">
          {{
            hero_media
            | image_url: width: 1500
            | image_tag:
              loading: 'eager',
              fetchpriority: 'high',
              widths: '375, 550, 750, 1100, 1500',
              sizes: '(min-width: 750px) 50vw, 100vw',
              alt: hero_media.alt
          }}
        </a>
      {%- endif -%}
    </div>
  </div>
</div>

{% schema %}
${JSON.stringify(HERO_SECTION_SCHEMA, null, 2)}
{% endschema %}
`;
