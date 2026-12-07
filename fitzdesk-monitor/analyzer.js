import Groq from 'groq-sdk';
import { GROQ_MODEL } from './groqConfig.js';
import { parse as parseHtml } from 'node-html-parser';
import { logInfo, logWarn } from './notifier.js';

let _analyzerClient = null;
function getClient() {
  if (!_analyzerClient) {
    if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY no definida');
    _analyzerClient = new Groq({ apiKey: process.env.GROQ_API_KEY });
  }
  return _analyzerClient;
}

import { slugify } from './utils/slugify.js';

function today() {
  return new Date().toISOString().slice(0, 10);
}

function detectCategory(text) {
  const t = text.toLowerCase();
  if (/ratón|raton|mouse|logitech mx|lift vertical|mx anywhere/.test(t)) return 'ratones';
  if (/teclado|keyboard|mecánico|mecanico|keychron|corsair k|razer hunt/.test(t)) return 'teclados';
  if (/monitor|pantalla|display|benq|dell s\d|lg \d+u/.test(t)) return 'monitores';
  if (/portátil|portatil|laptop|notebook|macbook|thinkpad|gram/.test(t)) return 'portatiles';
  return 'setups';
}

export async function searchPcComponentes(productName) {
  const query = encodeURIComponent(productName);
  const searchUrl = `https://www.pccomponentes.com/buscador/?query=${query}`;

  try {
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'es-ES,es;q=0.9',
        'Accept': 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      logWarn(`⚠️ PcComponentes respondió ${res.status} → usando enlace de búsqueda`);
      return { found: false, precio: 'Ver en PcComponentes', url: searchUrl };
    }

    const html = await res.text();
    const root = parseHtml(html);

    let precio = null;
    let url = null;

    const card = root.querySelector('[class*="product-card"]');
    if (card) {
      const priceEl = card.querySelector('[class*="product-card__price"],[class*="price"],[data-price]');
      const anchor  = card.querySelector('a[href]');
      const rawPrice = priceEl?.text?.trim() ?? '';
      const href     = anchor?.getAttribute('href') ?? '';
      if (rawPrice) precio = rawPrice.replace(/\s+/g, ' ').trim();
      if (href) url = href.startsWith('http') ? href : `https://www.pccomponentes.com${href}`;
    }

    if (precio && url) {
      logInfo(`✅ Precio encontrado: ${precio} → ${url}`);
      return { found: true, precio, url };
    }

    logWarn(`⚠️ Precio no encontrado → usando enlace de búsqueda`);
    return { found: false, precio: 'Ver en PcComponentes', url: searchUrl };

  } catch (err) {
    logWarn(`⚠️ Error buscando en PcComponentes: ${err.message} → usando enlace de búsqueda`);
    return { found: false, precio: 'Ver en PcComponentes', url: searchUrl };
  }
}

function injectPcData(content, pcResult) {
  const { precio, url, found } = pcResult;
  const precioDisplay = found ? precio : 'Ver en PcComponentes';

  let updated = content
    .replace(/^precio:\s*"[^"]*"/m, `precio: "${precioDisplay}"`)
    .replace(/^enlace_afiliado:\s*"[^"]*"/m, `enlace_afiliado: "${url}"`);

  if (found) {
    updated = updated.replace(
      /^(enlace_afiliado:\s*"[^"]*")$/m,
      `$1\nprecio_encontrado_automaticamente: true`,
    );
  }

  // Insertar nota de precio después del cierre del frontmatter
  const fmEnd = updated.indexOf('\n---\n');
  if (fmEnd !== -1) {
    const note = [
      `> 💰 **Precio detectado automáticamente**: ${precioDisplay}`,
      `> 🔗 **Enlace PcComponentes**: ${url}`,
      `> ⚠️ Verifica el precio antes de publicar ya que puede haber cambiado desde la generación del borrador.`,
      '',
    ].join('\n');
    updated = updated.slice(0, fmEnd + 5) + note + updated.slice(fmEnd + 5);
  }

  return updated;
}

function getSpecsTemplate(categoria) {
  switch (categoria) {
    case 'ratones':
      return `conectividad: "[p.ej. 'Bluetooth 5 / 2.4GHz']"
cable: "[Inalámbrico | Con cable | Ambos]"
dpi: "[p.ej. '200 – 8000 ppp']"
bateria: "[p.ej. '70 días' o '400h']"
peso: "[p.ej. '141g']"
compatible: "[p.ej. 'Windows / macOS']"`;
    case 'teclados':
      return `conectividad: "[p.ej. 'USB-C / Bluetooth / 2.4GHz']"
cable: "[Con cable | Inalámbrico | Ambos]"
switches: "[p.ej. 'Gateron Red' o 'Cherry MX Brown']"
formato: "[TKL | 75% | 65% | Completo]"
retroiluminacion: "[RGB | Blanca | Sin retroiluminación]"
bateria: "[p.ej. '4000 mAh' — omitir si es solo con cable]"
compatible: "[p.ej. 'Mac / Windows']"`;
    case 'monitores':
      return `tamano: "[p.ej. '27 pulgadas']"
resolucion: "[p.ej. '4K (3840×2160)' o 'QHD (2560×1440)']"
panel: "[IPS | VA | OLED | TN]"
frecuencia: "[p.ej. '60 Hz' o '144 Hz']"
puertos: "[p.ej. '2× HDMI, 1× USB-C, 1× DP']"
brillo: "[p.ej. '400 nits']"
hdr: "[p.ej. 'HDR400' o 'Sin HDR']"
usb_c_vatios: "[p.ej. '96W' — omitir si no tiene USB-C con carga]"`;
    case 'portatiles':
      return `procesador: "[p.ej. 'Intel Core Ultra 7' o 'AMD Ryzen 7']"
ram: "[p.ej. '16 GB LPDDR5']"
almacenamiento: "[p.ej. '512 GB NVMe SSD']"
pantalla_tamano: "[p.ej. '14 pulgadas']"
pantalla_tipo: "[p.ej. 'IPS 1920×1200' o 'OLED 2880×1800']"
bateria: "[p.ej. '72 Wh / ~18h']"
peso: "[p.ej. '1,2 kg']"
puertos: "[p.ej. '2× USB-C, 2× USB-A, HDMI']"
so: "[p.ej. 'Windows 11 Home' o 'Sin SO']"`;
    case 'perifericos':
      return `conectividad: "[p.ej. 'USB / Bluetooth']"
cable: "[Con cable | Inalámbrico | Ambos]"
bateria: "[p.ej. '20h' — omitir si es solo USB]"
compatible: "[p.ej. 'Windows / macOS / Linux']"`;
    default:
      return '';
  }
}

export async function generateDraft({ title, description, link, source }) {
  logInfo(`Generando borrador para: "${title}"`);

  const slug = slugify(title);
  const categoria = detectCategory(title + ' ' + description);

  const prompt = `Eres el redactor principal de FitzDesk, una web española de análisis de periféricos y setups para teletrabajo y productividad. Tono: cercano, honesto y técnico. Audiencia: trabajadores remotos que quieren mejorar su setup sin ser expertos en hardware.

PRINCIPIOS EDITORIALES OBLIGATORIOS:
- VERACIDAD: Nunca inventes pruebas. Usa "Según sus especificaciones...", "Sobre el papel...", "Cabe esperar que..."
- INDEPENDENCIA: No ocultes defectos importantes
- SIN ABSOLUTOS: No uses "El mejor del mercado". Usa "Destaca dentro de su categoría"
- Idioma: español de España

Basándote en esta noticia detectada automáticamente:
- Título: ${title}
- Descripción: ${description}
- Fuente: ${source}
- URL original: ${link}

Genera un borrador de análisis en Markdown con este frontmatter exacto:

---
title: "[título SEO, máximo 70 caracteres]"
categoria: "${categoria}"
fecha: "${today()}"
descripcion: "[descripción SEO, máximo 150 caracteres]"
imagen: "/images/articulos/${slug}.webp"
puntuacion: [número con una decimal, usando esta rúbrica obligatoria: 7.0=cumple lo básico sin destacar; 7.5=buena opción con limitaciones claras; 8.0=sólido y recomendable; 8.5=muy bueno, destaca en su categoría; 9.0=referente de categoría; 9.5+=casi perfecto (rarísimo). Usa decimales SOLO para diferenciar productos dentro del mismo tier (ej: 8.1 vs 8.3 = ambos "sólidos" pero uno mejor que otro). Nunca uses más de un decimal. Ningún producto debe superar 8.5 salvo que sea genuinamente el referente de su categoría. Productos de nicho, lanzamientos sin precio confirmado o con pocas unidades vendidas deben tender a 7.0-7.5 por defecto.]
precio: "pendiente"
enlace_afiliado: "https://www.pccomponentes.com"
tiempo_lectura: "7 min"
tipo: "analisis"
keyword_principal: "[keyword principal del producto]"
keywords_secundarias:
  - "[keyword 2]"
  - "[keyword 3]"
  - "[keyword 4]"
fitzQuote: "[veredicto corto de Fitz en 2-3 frases, terminando con 'Mi nota: X.X/10' — la nota debe coincidir exactamente con el campo puntuacion]"
instagram_veredicto: "[frase corta del veredicto de Fitz para el slide 4 de Instagram, máximo 18 palabras, sin emojis, primera persona]"
instagram_pros_frases:
  - "[frase de impacto real para el pro 1, máximo 8 palabras, tono cercano]"
  - "[frase de impacto real para el pro 2, máximo 8 palabras]"
  - "[frase de impacto real para el pro 3, máximo 8 palabras]"
  - "[frase de impacto real para el pro 4, máximo 8 palabras]"
instagram_contras_frases:
  - "[frase de impacto real para el contra 1, máximo 8 palabras]"
  - "[frase de impacto real para el contra 2, máximo 8 palabras]"
  - "[frase de impacto real para el contra 3, máximo 8 palabras]"
borrador: true
${getSpecsTemplate(categoria)}
---

<!--
⚠️  BORRADOR AUTOMÁTICO — Revisar antes de publicar
📋  Pendiente:
    - [ ] Precio real en PcComponentes
    - [ ] Enlace de afiliado exacto
    - [ ] Imagen real del producto
    - [ ] Verificar puntuación con análisis real
    - [ ] Especificaciones técnicas detalladas
    - [ ] Eliminar borrador: true al publicar
-->

Escribe el cuerpo del artículo con estas secciones. Marca con [COMPLETAR: descripción] donde falte información concreta:

## Introducción
2 párrafos. Por qué este producto es relevante para el trabajador remoto. A quién va dirigido. Sin adelantar la conclusión.

## Características técnicas explicadas
Las 4-5 specs más importantes. Traduce cada spec a un beneficio real de uso. Nunca copies fichas técnicas literalmente.

## Experiencia de uso esperada
Basada únicamente en especificaciones. Usa "cabe esperar que..." o "por sus características...". 2-3 escenarios reales de uso en teletrabajo.

## Lo mejor
- **ventaja en negrita** + frase de explicación (4-5 puntos)

## Lo mejorable
- 2-3 puntos débiles honestos

## ¿Para quién es ideal?
**Perfil A (sí):** usuario que sacará el máximo partido. Sé específico (horas de uso, necesidades concretas).
**Perfil B (no):** usuario que debería buscar otra opción.

## Preguntas frecuentes

**¿Merece la pena comprarlo?**
Respuesta directa en 2-3 líneas.

**¿Cuál es su principal ventaja respecto a la competencia?**
La ventaja más diferencial en 2-3 líneas.

**¿Qué alternativa existe en el mismo rango de precio?**
Nombra 1 alternativa concreta.

## 🐿️ Fitz recomienda
Veredicto en primera persona. Exactamente 3 frases: punto fuerte clave + punto débil más importante + frase de cierre con recomendación. Termina con: "Mi nota: X.X/10" — la nota debe ser idéntica al campo puntuacion del frontmatter (misma rúbrica: 7.0=básico, 7.5=limitaciones claras, 8.0=sólido, 8.5=destacado, 9.0=referente, 9.5+=excepcional).

## Conclusión
1 párrafo de cierre orientado a la acción. Sin ser agresivo.

> ⚠️ **Aviso de afiliado**: Si compras a través de nuestros enlaces podemos recibir una pequeña comisión sin coste adicional para ti. Esto nos ayuda a seguir publicando análisis honestos e independientes.

Extensión: 900-1.100 palabras en el cuerpo. Español de España.

INSTRUCCIONES PARA LOS CAMPOS DE INSTAGRAM EN EL FRONTMATTER:
- instagram_veredicto: Una sola frase (máximo 18 palabras) en primera persona, sin emojis. Condensa la esencia del veredicto de Fitz para el slide 4. Ejemplo: "Si trabajas muchas horas al ordenador, este ratón cambia las reglas del juego."
- instagram_pros_frases: Exactamente 4 frases, en el mismo orden que los bullets de "## Lo mejor". Cada una describe el IMPACTO REAL del pro para quien teletrabaja, no el dato técnico. Máximo 8 palabras. Tono cercano, como hablarle a un amigo. No repetir palabras del bullet. Frases MALAS: "Rueda menos fluida causa frustración". Frases BUENAS: "Olvídate de cargarlo durante semanas", "El cursor va exactamente donde quieres".
- instagram_contras_frases: Exactamente 3 frases, en el mismo orden que los bullets de "## Lo mejorable". Mismas reglas: impacto real, máximo 8 palabras, tono cercano, sin repetir palabras del bullet.`;

  const completion = await getClient().chat.completions.create({
    model: GROQ_MODEL,
    max_tokens: 6000,
    reasoning_effort: 'low',
    messages: [{ role: 'user', content: prompt }],
  });

  const content = completion.choices[0]?.message?.content ?? '';
  const tokensUsed = completion.usage?.total_tokens ?? 0;

  if (!content) {
    logWarn(`Groq no devolvió contenido para "${title}"`);
    return null;
  }

  // Forzar borrador: true — la IA genera el frontmatter como texto libre y
  // puede desviarse del ejemplo del prompt (p. ej. escribir "false")
  const normalizedContent = /^borrador:\s*(true|false)\s*$/m.test(content)
    ? content.replace(/^borrador:\s*(true|false)\s*$/m, 'borrador: true')
    : content.replace(/\n---\n/, '\nborrador: true\n---\n');

  // Buscar precio real en PcComponentes
  logInfo(`  🔍 Buscando precio en PcComponentes para: "${title}"`);
  const pcResult = await searchPcComponentes(title);
  const enrichedContent = injectPcData(normalizedContent, pcResult);

  return {
    content: enrichedContent,
    slug,
    categoria,
    pcPrice:     pcResult.precio,
    pcUrl:       pcResult.url,
    pcFound:     pcResult.found,
    tokensUsed,
  };
}
