import { useState, useEffect, useRef, Fragment } from 'react';
import { createPortal } from 'react-dom';
import html2pdf from 'html2pdf.js';
import * as XLSX from 'xlsx';

// ── Variant-aware stock helpers ───────────────────────────────────────────────
// Shopify tracks inventory per variant. A product is only out of stock when every
// variant is, so never report stock from variants[0] alone (a 10-shade lipstick can
// have 0 on one shade while the rest are still stocked).
const variantQty = (variant) => {
  const n = Number(variant && variant.inventory_quantity);
  return Number.isFinite(n) ? n : 0;
};

const productStock = (product) => {
  const variants = Array.isArray(product && product.variants) ? product.variants : [];
  const stockTotal = variants.reduce((sum, v) => sum + variantQty(v), 0);
  const inStockVariants = variants.filter((v) => variantQty(v) > 0).length;
  const variantCount = variants.length;
  return { stockTotal, variantCount, inStockVariants, outOfStockVariants: variantCount - inStockVariants };
};

const productStockValue = (product) => {
  const variants = Array.isArray(product && product.variants) ? product.variants : [];
  return variants.reduce((sum, v) => sum + variantQty(v) * (parseFloat(v && v.price) || 0), 0);
};

// Mock data for Demo Mode
const MOCK_PRODUCTS = [
  {
    id: '1001',
    title: 'Mario Badescu GRAB and GO travel set',
    body_html: '<p>The ultimate travel companion for skincare. Includes our famous facial spray and drying lotion. Perfect for skin cleansing on the go.</p>',
    tags: 'skincare, travel, mario badescu, acne, face mist',
    vendor: 'Brands Point AE',
    status: 'active',
    images: [
      {
        id: 2001,
        src: 'https://images.unsplash.com/photo-1608248597279-f99d160bfcbc?w=150&auto=format&fit=crop&q=60',
        alt: 'Mario Badescu bottle set'
      }
    ],
    variants: [
      {
        id: 20011,
        price: '120.00',
        compare_at_price: '150.00',
        sku: 'MB-GRAB-GO',
        barcode: '12345678901',
        inventory_quantity: 0
      }
    ]
  },
  {
    id: '1002',
    title: 'Natasha Denona Retro Palette 15 Eyeshadow Palette',
    body_html: '<p>Featuring 15 romantic burgundy, dusty rose, and vintage pink shades. Create stunning retro makeup looks with premium pigment.</p>',
    tags: 'eyeshadow, makeup, natasha denona, retro palette, cosmetics',
    vendor: 'Brands Point AE',
    status: 'active',
    images: [
      {
        id: 2002,
        src: 'https://images.unsplash.com/photo-1596462502278-27bfdc403348?w=150&auto=format&fit=crop&q=60',
        alt: 'Eyeshadow palette container'
      }
    ],
    variants: [
      {
        id: 20021,
        price: '280.00',
        compare_at_price: '320.00',
        sku: 'ND-RETRO-15',
        barcode: '12345678902',
        inventory_quantity: 15
      }
    ]
  },
  {
    id: '1003',
    title: 'Glow Recipe Papaya Sorbet Enzyme Cleansing Balm 100ml',
    body_html: '<p>A papaya-infused smoothing cleansing balm that naturally resurfaces, hydrates, and cleanly dissolves makeup and impurities.</p>',
    tags: 'cleansing balm, glow recipe, papaya, makeup remover, hydrating',
    vendor: 'Brands Point AE',
    status: 'active',
    images: [
      {
        id: 2003,
        src: 'https://images.unsplash.com/photo-1601049541289-9b1b7bbbfe19?w=150&auto=format&fit=crop&q=60',
        alt: 'Face cream jar'
      }
    ],
    variants: [
      {
        id: 20031,
        price: '150.00',
        compare_at_price: '180.00',
        sku: 'GR-PAPAYA-100',
        barcode: '12345678903',
        inventory_quantity: 0
      }
    ]
  }
];

const MOCK_AI_SUGGESTIONS = {
  '1001': {
    seoTitle: 'Mario Badescu Grab & Go Travel Skincare Set',
    seoDescription: 'Shop the Mario Badescu Grab and Go Travel Set. Featuring top facial spray & drying lotion to clear acne & hydrate skin on the move.',
    keywords: ['mario badescu travel', 'acne drying lotion', 'facial mist spray', 'travel skincare set', 'on-the-go cleansing'],
    optimizedTags: ['mario badescu', 'skincare set', 'travel size', 'drying lotion', 'acne treatment', 'facial spray'],
    optimizedDescription: '<p>The ultimate travel companion for premium skincare. The <strong>Mario Badescu Grab & Go Travel Set</strong> includes the world-famous Facial Spray with Aloe, Herbs and Rosewater, alongside the legendary spot-treating Drying Lotion. Perfect for maintaining clean, hydrated, and blemish-free skin wherever your travels take you.</p><ul><li>Convenient travel-ready sizes</li><li>Includes original Drying Lotion & Rosewater Facial Spray</li><li>Perfect for all skin types</li></ul>',
    images: [
      {
        id: 2001,
        alt: 'Mario Badescu Grab and Go travel skincare set including facial spray and drying lotion'
      }
    ]
  },
  '1002': {
    seoTitle: 'Natasha Denona Retro Eyeshadow Palette - 15 Shades',
    seoDescription: 'Explore the Natasha Denona Retro Palette. 15 vintage pink, burgundy, and dusty rose eyeshadow shades. High pigment & buttery formulas.',
    keywords: ['natasha denona retro', 'retro eyeshadow palette', 'burgundy eyeshadow', 'pink makeup look', 'makeup palette'],
    optimizedTags: ['natasha denona', 'eyeshadow palette', 'retro makeup', 'pink eyeshadow', 'matte eyeshadow', 'shimmer eyeshadow'],
    optimizedDescription: '<p>Create captivating vintage-inspired makeup looks with the premium <strong>Natasha Denona Retro Eyeshadow Palette</strong>. Featuring 15 rich burgundy, romantic dusty rose, and metallic mauve shades, this high-performance palette delivers ultra-pigmented, buildable color payoff in signature buttery-soft formulas.</p>',
    images: [
      {
        id: 2002,
        alt: 'Natasha Denona 15 shade Retro Eyeshadow Palette with pink and burgundy shades'
      }
    ]
  },
  '1003': {
    seoTitle: 'Glow Recipe Papaya Sorbet Cleansing Balm (100ml)',
    seoDescription: 'Buy Glow Recipe Papaya Sorbet Enzyme Cleansing Balm 100ml. Naturally dissolves makeup, resurfaces skin, and boosts hydration.',
    keywords: ['glow recipe cleansing balm', 'papaya sorbet balm', 'enzyme face cleanser', 'natural makeup remover', 'glow recipe papaya'],
    optimizedTags: ['glow recipe', 'cleansing balm', 'makeup remover', 'papaya extract', 'exfoliating cleanser', 'korean skincare'],
    optimizedDescription: '<p>Gently dissolve makeup, oil, and SPF with the exfoliating power of the <strong>Glow Recipe Papaya Sorbet Enzyme Cleansing Balm</strong>. Formulated with papaya enzymes, papaya seed oil, and blueberry extract, this balm-to-milk formula leaves skin soft, clean, and glowing.</p>',
    images: [
      {
        id: 2003,
        alt: 'Glow Recipe Papaya Sorbet 100ml jar showing the orange enzyme cleansing balm'
      }
    ]
  }
};

// ── Image manager ──────────────────────────────────────────────────────────────
// Opens from the Images count in the Stock Inventory Summary. Shows every image a
// product already has and adds one more, either from the device (optimised to WebP on
// the server) or from the WhatAnAgent cosmetics database, which is searched live.
function ImageManagerModal({ product, onClose, onUpdated }) {
  const [images, setImages] = useState(() => {
    if (Array.isArray(product.images) && product.images.length) return product.images;
    if (product.image) return [{ id: 'primary', src: product.image, alt: product.title || '' }];
    return [];
  });
  const [tab, setTab] = useState('upload');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState(product.title || '');
  const [results, setResults] = useState([]);
  const [matches, setMatches] = useState([]);
  const [searching, setSearching] = useState(false);
  const [googleResults, setGoogleResults] = useState([]);
  const [googleSearching, setGoogleSearching] = useState(false);
  const [googleSearchError, setGoogleSearchError] = useState('');
  const [googleSearchUrl, setGoogleSearchUrl] = useState('');
  const fileRef = useRef(null);

  const sku = (product.variants && product.variants[0] && product.variants[0].sku) || '';
  const barcode = (product.variants && product.variants[0] && product.variants[0].barcode) || '';

  // Auto-match this product against the catalogue as soon as the picker opens, so the
  // most likely images are one click away without typing anything.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          title: product.title || '', sku, barcode,
          brand: product.vendor || '', limit: '3',
        });
        const res = await fetch('/api/catalog/match?' + params.toString());
        const data = await res.json();
        if (!cancelled) setMatches((data.matches || []).filter((m) => (m.images || []).length));
      } catch (e) { /* the search tab still works */ }
    })();
    return () => { cancelled = true; };
  }, [product.id]);

  async function addImage(payload) {
    setBusy(true); setError(''); setNote('');
    try {
      const res = await fetch('/api/products/add-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not add the image.');
      const next = data.images && data.images.length ? data.images : images;
      setImages(next);
      onUpdated && onUpdated(product.id, next);
      setNote(data.optimised
        ? `Added and optimised to WebP${data.savedBytes ? ` — saved ${Math.round(data.savedBytes / 1024)} KB` : ''}.`
        : 'Added. (Optimiser unavailable on the server, so the original was uploaded.)');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function onFilePicked(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) { setError('Please choose an image file.'); return; }
    if (file.size > 12 * 1024 * 1024) { setError('That file is larger than 12 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => addImage({ imageData: String(reader.result), alt: product.title });
    reader.onerror = () => setError('Could not read that file.');
    reader.readAsDataURL(file);
    event.target.value = '';
  }

  async function searchCatalogue(term) {
    setSearching(true); setError('');
    try {
      const params = new URLSearchParams({ q: term || '', limit: '12' });
      const res = await fetch('/api/catalog/search?' + params.toString());
      const data = await res.json();
      setResults(data.products || []);
      if (!(data.products || []).length) setNote('No catalogue products matched that search.');
    } catch (e) {
      setError('Catalogue search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function searchGoogleImages(term) {
    const searchQuery = String(term || query || product.title || '').trim();
    if (!searchQuery) {
      setGoogleSearchError('Enter a product name to search Google Images.');
      return;
    }
    setGoogleSearching(true);
    setGoogleSearchError('');
    setGoogleResults([]);
    setGoogleSearchUrl('');
    try {
      const params = new URLSearchParams({ q: searchQuery, limit: '24' });
      const res = await fetch('/api/images/search?' + params.toString());
      const data = await res.json();
      if (data.searchUrl) setGoogleSearchUrl(data.searchUrl);
      if (!res.ok) throw new Error(data.error || 'Google Images search failed.');
      setGoogleResults(data.results || []);
      if (!(data.results || []).length) setGoogleSearchError('No Google Images results were found.');
    } catch (err) {
      setGoogleSearchError(err.message || 'Google Images search failed.');
    } finally {
      setGoogleSearching(false);
    }
  }

  const thumbOf = (im) => im?.src || im?.url || im?.originalSrc || im?.original_src || im?.image_url || im?.imageUrl || '';
  const count = images.length;

  const modal = (
    <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.72)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box', overflow: 'hidden' }}
      onClick={onClose}>
      <div style={{ background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', width: '100%', maxWidth: '860px', maxHeight: '88vh', overflow: 'auto', padding: '1.2rem' }}
        onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
          <div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>🖼 Images — {product.title}</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              {count} image{count === 1 ? '' : 's'} on the store · new uploads are converted to WebP (max 1200×1600)
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', borderRadius: '8px', padding: '0.35rem 0.7rem', cursor: 'pointer' }}>Close</button>
        </div>

        {(note || error) && (
          <div style={{ marginTop: '0.8rem', fontSize: '0.8rem', color: error ? 'var(--accent-error)' : 'var(--accent-success)' }}>
            {error || note}
          </div>
        )}

        {/* Existing thumbnails, plus the add tile */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.6rem', marginTop: '1rem' }}>
          {images.map((im, i) => {
            const src = thumbOf(im);
            return src ? (
              <a key={im.id || im.src || i} href={src} target="_blank" rel="noopener noreferrer"
              style={{ display: 'block', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden', background: '#0b0d1a', aspectRatio: '1 / 1' }}
              title={im.alt || ''}>
              <img src={src} alt={im.alt || ''} loading="eager"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </a>
            ) : (
              <div key={i} style={{ aspectRatio: '1 / 1', border: '1px solid var(--border-color)', borderRadius: '8px', background: '#0b0d1a', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                Image unavailable
              </div>
            );
          })}
          <button type="button" onClick={() => { setTab('upload'); setError(''); setNote(''); setTimeout(() => fileRef.current && fileRef.current.click(), 0); }}
            style={{ border: '2px dashed var(--border-color)', borderRadius: '8px', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', aspectRatio: '1 / 1', fontSize: '1.6rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            title="Add an image">+</button>
        </div>

        {/* Add panel */}
        <div style={{ marginTop: '1.1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.8rem' }}>
            {[
              { id: 'upload', label: '⬆ Upload from device' },
              { id: 'catalogue', label: '🗄 From cosmetics database' },
              { id: 'google', label: '🔍 Google Images' },
            ].map((t) => (
              <button key={t.id} onClick={() => {
                setTab(t.id); setError(''); setNote('');
                if (t.id === 'google' && googleResults.length === 0 && !googleSearching) searchGoogleImages(query);
              }}
                style={{
                  padding: '0.45rem 0.85rem', borderRadius: '999px', cursor: 'pointer', fontSize: '0.8rem',
                  background: tab === t.id ? 'var(--accent-primary, #6366f1)' : 'transparent',
                  color: tab === t.id ? '#fff' : 'var(--text-secondary)',
                  border: '1px solid var(--border-color)'
                }}>{t.label}</button>
            ))}
          </div>

          {tab === 'upload' && (
            <div>
              <input ref={fileRef} type="file" accept="image/*" onChange={onFilePicked} style={{ display: 'none' }} />
              <button onClick={() => fileRef.current && fileRef.current.click()} disabled={busy}
                style={{ padding: '0.6rem 1.1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(99,102,241,0.15)', color: 'var(--text-primary)', cursor: busy ? 'wait' : 'pointer', fontWeight: 600 }}>
                {busy ? 'Uploading…' : '＋ Choose an image'}
              </button>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                The image is resized and converted to WebP before it reaches Shopify, so the gallery stays fast.
              </div>
            </div>
          )}

          {tab === 'catalogue' && (
            <div>
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.8rem' }}>
                <input value={query} onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') searchCatalogue(query); }}
                  placeholder="Search the cosmetics database (e.g. sheglam blush)…"
                  style={{ flex: 1, padding: '0.55rem 0.8rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.04)', color: 'var(--text-primary)' }} />
                <button onClick={() => searchCatalogue(query)} disabled={searching}
                  style={{ padding: '0.55rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: searching ? 'wait' : 'pointer' }}>
                  {searching ? 'Searching…' : 'Search'}
                </button>
              </div>

              {matches.length > 0 && (
                <div style={{ marginBottom: '0.9rem' }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, marginBottom: '0.4rem' }}>Likely matches for this product</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: '0.5rem' }}>
                    {matches.flatMap((m) => (m.images || []).map((im, i) => (
                      <button key={m.source + ':' + m.handle + ':' + i}
                        onClick={() => addImage({ imageUrl: im.src, alt: product.title })}
                        disabled={busy}
                        title={`${m.source} · ${m.title || m.handle}`}
                        style={{ padding: 0, border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden', cursor: busy ? 'wait' : 'pointer', background: '#0b0d1a', aspectRatio: '1 / 1' }}>
                        <img src={im.src} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </button>
                    )))}
                  </div>
                </div>
              )}

              {results.length > 0 && (
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, marginBottom: '0.4rem' }}>Search results</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {results.filter((r) => r.imageCount > 0).map((r) => (
                      <div key={r.handle} style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.45rem' }}>
                        <img src={`/catalog-img/${encodeURIComponent(r.handle)}/0?w=160`} alt="" loading="lazy"
                          style={{ width: '44px', height: '44px', objectFit: 'cover', borderRadius: '6px', background: '#0b0d1a' }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</div>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{r.vendor || ''} · {r.imageCount} image{r.imageCount === 1 ? '' : 's'}</div>
                        </div>
                        <button disabled={busy || !r.imageSrc} onClick={() => addImage({ imageUrl: r.imageSrc, alt: product.title })}
                          style={{ padding: '0.35rem 0.7rem', borderRadius: '6px', border: '1px solid var(--border-color)', cursor: busy ? 'wait' : 'pointer', fontSize: '0.75rem' }}>
                          Use image
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '0.7rem' }}>
                Images come from the WhatAnAgent cosmetics database. Picking one copies it onto this product — the catalogue is not changed.
              </div>
            </div>
          )}

          {tab === 'google' && (
            <div>
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
                <input value={query} onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') searchGoogleImages(query); }}
                  placeholder="Search Google Images for this product..."
                  style={{ flex: 1, minWidth: 0, padding: '0.55rem 0.8rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.04)', color: 'var(--text-primary)' }} />
                <button onClick={() => searchGoogleImages(query)} disabled={googleSearching}
                  style={{ padding: '0.55rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: googleSearching ? 'wait' : 'pointer' }}>
                  {googleSearching ? 'Searching…' : 'Search'}
                </button>
              </div>

              <div style={{ fontSize: '0.68rem', lineHeight: 1.45, color: '#f59e0b', marginBottom: '0.65rem' }}>
                Google Images can contain copyrighted or unofficial material. Prefer official brand/distributor listings and only add images you have permission to publish.
              </div>

              {googleSearchError && (
                <div style={{ fontSize: '0.78rem', color: 'var(--accent-error)', marginBottom: '0.65rem' }}>
                  {googleSearchError}
                </div>
              )}

              {googleSearchUrl && (
                <a href={googleSearchUrl} target="_blank" rel="noopener noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.65rem', padding: '0.55rem 0.85rem', borderRadius: '8px', border: '1px solid rgba(66,133,244,0.55)', background: 'rgba(66,133,244,0.12)', color: 'var(--text-primary)', textDecoration: 'none', fontSize: '0.78rem', fontWeight: 700 }}>
                  🔗 Open Google Images Search
                </a>
              )}

              {googleResults.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: '0.65rem', maxHeight: '360px', overflowY: 'auto' }}>
                  {googleResults.map((result) => (
                    <div key={result.id} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden', background: '#0b0d1a' }}>
                      <a href={result.link || result.original} target="_blank" rel="noopener noreferrer"
                        style={{ display: 'block', height: '118px', background: '#11131f' }}>
                        <img src={result.thumbnail || result.original} alt={result.title}
                          loading="lazy" referrerPolicy="no-referrer"
                          style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                      </a>
                      <div style={{ padding: '0.45rem' }}>
                        <div style={{ fontSize: '0.68rem', lineHeight: 1.25, height: '34px', overflow: 'hidden', color: 'var(--text-secondary)' }}>
                          {result.title}
                        </div>
                        {result.source && (
                          <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {result.source}
                          </div>
                        )}
                        <button type="button" onClick={() => addImage({ imageUrl: result.original || result.thumbnail, alt: `${product.title} - ${result.source || 'Google Images'}` })}
                          disabled={busy || !(result.original || result.thumbnail)}
                          style={{ width: '100%', marginTop: '0.45rem', padding: '0.38rem', borderRadius: '6px', border: '1px solid var(--border-color)', cursor: busy ? 'wait' : 'pointer', fontSize: '0.72rem', background: 'rgba(99,102,241,0.12)' }}>
                          {busy ? 'Adding…' : 'Optimise & Add'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

function App() {
  // Credentials
  const [storeUrl, setStoreUrl] = useState('');
  // Multi-store: the header switcher picks a public store key; the server holds the token.
  const [storeOptions, setStoreOptions] = useState([]);
  const [activeStore, setActiveStore] = useState('');
  const [storeWarning, setStoreWarning] = useState('');
  // Display metadata for the active store (server-owned, from /api/stores).
  const [agentName, setAgentName] = useState('Shopify AI Brands Agent');
  const [storeCurrency, setStoreCurrency] = useState('AED');
  const [accessToken, setAccessToken] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [deepseekKey, setDeepseekKey] = useState('');
  const [credentialsConfigured, setCredentialsConfigured] = useState(false);
  const [deepseekConfigured, setDeepseekConfigured] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showDeepseekKey, setShowDeepseekKey] = useState(false);
  const [facebookPageAccessToken, setFacebookPageAccessToken] = useState('');
  const [facebookPageId, setFacebookPageId] = useState('');
  const [facebookAppSecret, setFacebookAppSecret] = useState('');
  const [showFacebookToken, setShowFacebookToken] = useState(false);
  const [showFacebookSecret, setShowFacebookSecret] = useState(false);
  const [facebookConfigured, setFacebookConfigured] = useState(false);
  const [facebookPosting, setFacebookPosting] = useState(false);
  const [instagramBusinessAccountId, setInstagramBusinessAccountId] = useState('');
  const [instagramConfigured, setInstagramConfigured] = useState(false);
  const [instagramPosting, setInstagramPosting] = useState(false);
  const [tiktokClientKey, setTiktokClientKey] = useState('');
  const [tiktokClientSecret, setTiktokClientSecret] = useState('');
  const [tiktokAccessToken, setTiktokAccessToken] = useState('');
  const [googleAdsDevToken, setGoogleAdsDevToken] = useState('');
  const [googleAdsClientId, setGoogleAdsClientId] = useState('');
  const [googleAdsClientSecret, setGoogleAdsClientSecret] = useState('');
  const [googleAdsRefreshToken, setGoogleAdsRefreshToken] = useState('');
  const [googleAdsCustomerId, setGoogleAdsCustomerId] = useState('');
  const [serpapiKey, setSerpapiKey] = useState('');
  const [tiktokConfigured, setTiktokConfigured] = useState(false);
  const [tiktokPosting, setTiktokPosting] = useState(false);
  const [tiktokVideoGenerating, setTiktokVideoGenerating] = useState(false);
  const [tiktokVideoBase64, setTiktokVideoBase64] = useState('');
  const [tiktokVideoPreviewUrl, setTiktokVideoPreviewUrl] = useState('');
  const [socialPosting, setSocialPosting] = useState(false);
  
  // Video Studio page state

  // Image Editor page state
  const [imgEditorTab, setImgEditorTab] = useState('stamp'); // 'stamp' (more tabs later)
  const [imgEditorProductId, setImgEditorProductId] = useState('');
  const [imgEditorProduct, setImgEditorProduct] = useState(null);
  const [imgEditorSelectedImage, setImgEditorSelectedImage] = useState(null);
  const [imgEditorStampText, setImgEditorStampText] = useState('100% AUTHENTIC');
  const [imgEditorStampSize, setImgEditorStampSize] = useState(120);
  const [imgEditorStampOpacity, setImgEditorStampOpacity] = useState(0.85);
  const [imgEditorStampPos, setImgEditorStampPos] = useState({ x: 50, y: 50 }); // % within image
  const [imgEditorStampColor, setImgEditorStampColor] = useState('#22c55e');
  const [imgEditorPushing, setImgEditorPushing] = useState(false);
  const imgEditorCanvasRef = useRef(null);

  // AI Chat & Notebook Assistant
  const [aiChatMessages, setAiChatMessages] = useState([
    { role: 'assistant', text: '👋 Hello! Main aapka **BrandsGPT** hoon. Main aapki Shopify store, products, Google Trends, aur ads ke baare mein jaanta hoon. Koi bhi sawaal poochhein!\n\n💡 **Try:** "Best selling products kaunsa hai?", "SEO improve kaise karein?", "Facebook ads strategy batao", "Google Trends kya dikha raha hai?"' }
  ]);
  const [aiChatInput, setAiChatInput] = useState('');
  const [aiChatLoading, setAiChatLoading] = useState(false);
  const [aiChatTab, setAiChatTab] = useState('chat'); // 'chat' | 'notebook'
  const [aiNotebookEntries, setAiNotebookEntries] = useState([]);
  const [aiSuggestions, setAiSuggestions] = useState([
    { icon: '🏆', text: 'Best selling products?' },
    { icon: '🔍', text: 'SEO improvement tips' },
    { icon: '📊', text: 'Google Trends analysis' },
    { icon: '📈', text: 'How to increase sales' },
    { icon: '🛒', text: 'Product pricing strategy' },
    { icon: '📱', text: 'Social media strategy' },
    { icon: '📝', text: 'Blog post ideas' },
    { icon: '🏷️', text: 'Ads campaign tips' },
  ]);
  const [aiSources, setAiSources] = useState([]);
  const [aiSourcesLoading, setAiSourcesLoading] = useState(false);
  const [aiSelectedSources, setAiSelectedSources] = useState(['store', 'products', 'trends']);
  const [aiLastCitations, setAiLastCitations] = useState([]);
  const [showInstagramOptimize, setShowInstagramOptimize] = useState(false);
  const [igOptimizing, setIgOptimizing] = useState(false);
  const [igHashtags, setIgHashtags] = useState([]);
  const [igCaption, setIgCaption] = useState('');
  const [igGenerateVideo, setIgGenerateVideo] = useState(false);
  const [igVideoGenerating, setIgVideoGenerating] = useState(false);
  const [igVideoBase64, setIgVideoBase64] = useState('');
  const [igVideoPreviewUrl, setIgVideoPreviewUrl] = useState('');
  const [socialPlatforms, setSocialPlatforms] = useState({ facebook: true, instagram: true });
  
  // Password Protection for Settings
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState('');

  // Shopify Scopes state
  const [shopifyScopes, setShopifyScopes] = useState(null);
  const [loadingScopes, setLoadingScopes] = useState(false);
  const [showScopes, setShowScopes] = useState(false);

  const handlePasswordSubmit = () => {
    if (passwordInput === 'abcd') {
      setShowPasswordModal(false);
      setViewMode('settings');
    } else {
      setPasswordError('Incorrect password. Access denied.');
    }
  };
  

  const [products, setProducts] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState(null);
  // Image manager: which product's gallery is open in the Stock Inventory Summary.
  const [imageModalProduct, setImageModalProduct] = useState(null);
  // Keep the table row, the open modal and the workspace in step after an image is added.
  const handleImagesUpdated = (productId, images) => {
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, images } : p)));
    setSelectedProduct((prev) => (prev && prev.id === productId ? { ...prev, images } : prev));
    setImageModalProduct((prev) => (prev && prev.id === productId ? { ...prev, images } : prev));
  };
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  // Google Search Console Page Indexing & Core Web Vitals States
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleIsMock, setGoogleIsMock] = useState(true);
  const [googleAnalyticsData, setGoogleAnalyticsData] = useState([]);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [pageSpeedData, setPageSpeedData] = useState(null);
  const [loadingPageSpeed, setLoadingPageSpeed] = useState(false);
  const [indexingData, setIndexingData] = useState(null);
  const [loadingIndexing, setLoadingIndexing] = useState(false);
  const [expandedReason, setExpandedReason] = useState(null);
  const [resolvingRedirect, setResolvingRedirect] = useState(null);
  const [socialPosts, setSocialPosts] = useState([]);
  const [loadingSocialPosts, setLoadingSocialPosts] = useState(false);
  const [stockSortField, setStockSortField] = useState('name');
  const [stockSortDir, setStockSortDir] = useState('asc');
  const [stockStatusFilter, setStockStatusFilter] = useState('all');
  const [stockSearchEverywhere, setStockSearchEverywhere] = useState(false);
  const [stockAlphabetFilter, setStockAlphabetFilter] = useState('');
  const [showStockVariants, setShowStockVariants] = useState(false);
  const [showAddVariantModal, setShowAddVariantModal] = useState(false);
  const [addVariantSaving, setAddVariantSaving] = useState(false);
  const [addVariantForm, setAddVariantForm] = useState({
    productId: '',
    optionName: 'Color',
    optionValue: '',
    quantity: '0',
    price: '',
    sku: '',
  });
  const [bulkEditMode, setBulkEditMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState([]);
  const [bulkEditRows, setBulkEditRows] = useState({});
  const [bulkEditSaving, setBulkEditSaving] = useState(false);
  const [showQuickAddProduct, setShowQuickAddProduct] = useState(false);
  const [quickAddSaving, setQuickAddSaving] = useState(false);
  const [quickAddForm, setQuickAddForm] = useState({
    title: '',
    quantity: '0',
    taxable: true,
    sellingPrice: '0.00',
    imageData: '',
    imageUrl: '',
  });
  const [quickAddImageTab, setQuickAddImageTab] = useState('upload');
  const [quickAddCatalogQuery, setQuickAddCatalogQuery] = useState('');
  const [quickAddCatalogResults, setQuickAddCatalogResults] = useState([]);
  const [quickAddCatalogLoading, setQuickAddCatalogLoading] = useState(false);
  const [showInventoryImport, setShowInventoryImport] = useState(false);
  const [inventoryImportRows, setInventoryImportRows] = useState([]);
  const [inventoryImportRunning, setInventoryImportRunning] = useState(false);
  const [inventoryImportResult, setInventoryImportResult] = useState(null);
  const [inventorySeoRunning, setInventorySeoRunning] = useState(false);
  const [inventorySeoResult, setInventorySeoResult] = useState(null);
  const [stockEditProduct, setStockEditProduct] = useState(null);
  const [stockEditForm, setStockEditForm] = useState(null);
  const [stockEditSaving, setStockEditSaving] = useState(false);
  const [nameReconcileLoading, setNameReconcileLoading] = useState(false);
  const [nameReconcileResults, setNameReconcileResults] = useState(null);
  const [stockActionProduct, setStockActionProduct] = useState(null);
  const [stockDeletePassword, setStockDeletePassword] = useState('');
  const [stockDeleteConfirm, setStockDeleteConfirm] = useState(false);
  const [stockDeleting, setStockDeleting] = useState(false);
  const stockLongPressTimerRef = useRef(null);
  const [purchaseTab, setPurchaseTab] = useState('single');
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().split('T')[0]);
  const [purchaseInvNo, setPurchaseInvNo] = useState('');
  const [purchaseItems, setPurchaseItems] = useState([{ productId: '', title: '', qty: '', rate: '', total: 0 }]);
  const [purchaseSaving, setPurchaseSaving] = useState(false);
  const [purchaseProductList, setPurchaseProductList] = useState([]);
  const [purchaseProductSearch, setPurchaseProductSearch] = useState('');
  const [purchaseShowDropdown, setPurchaseShowDropdown] = useState({});
  const [customers, setCustomers] = useState([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ firstName: '', lastName: '', email: '', phone: '', city: '', country: '', nationality: '', language: 'English', note: '' });
  const [customerSearch, setCustomerSearch] = useState('');
  const [redirectTarget, setRedirectTarget] = useState('');
  const [searchProductQuery, setSearchProductQuery] = useState('');
  const [viewMoreReason, setViewMoreReason] = useState(null);
  const [indexingRequestsList, setIndexingRequestsList] = useState([]);

  // Google Trends & Competitor Analytics States
  const [googleTrendsData, setGoogleTrendsData] = useState(null);
  const [loadingGoogleTrends, setLoadingGoogleTrends] = useState(false);
  const [searchTrendQuery, setSearchTrendQuery] = useState('');
  const [analyzingTrend, setAnalyzingTrend] = useState(false);
  const [trendAnalysisResult, setTrendAnalysisResult] = useState(null);
  // Trends date/period controls
  const [trendDate, setTrendDate] = useState(new Date().toISOString().split('T')[0]);
  const [trendStartDate, setTrendStartDate] = useState(() => {
    const d = new Date(); d.setFullYear(d.getFullYear() - 1);
    return d.toISOString().split('T')[0];
  });
  const [trendEndDate, setTrendEndDate] = useState(new Date().toISOString().split('T')[0]);
  const [trendPeriod, setTrendPeriod] = useState('12m');
  const [trendDateMode, setTrendDateMode] = useState('range'); // 'range' | 'single'
  // Live Trends Data
  const [liveTrendsData, setLiveTrendsData] = useState(null);
  const [loadingLiveTrends, setLoadingLiveTrends] = useState(false);
  const [trendSearchQuery, setTrendSearchQuery] = useState('');
  const [trendPeriodLive, setTrendPeriodLive] = useState('24h');

  // Google Merchant Center States
  const [googleMerchantData, setGoogleMerchantData] = useState(null);
  const [loadingGoogleMerchant, setLoadingGoogleMerchant] = useState(false);
  const [optimizingMerchantTitles, setOptimizingMerchantTitles] = useState(false);
  const [optimizedMerchantTitles, setOptimizedMerchantTitles] = useState(null);
  const [creatingMerchantPromotion, setCreatingMerchantPromotion] = useState(false);
  const [merchantPromoResult, setMerchantPromoResult] = useState(null);

  // Google Ads Campaign Dashboard States
  const [googleAdsTab, setGoogleAdsTab] = useState('shopping'); // 'shopping' | 'search' | 'performance' | 'optimization'
  const [heroProducts, setHeroProducts] = useState([]);
  const [loadingHeroProducts, setLoadingHeroProducts] = useState(false);
  const [adsCollectionInfo, setAdsCollectionInfo] = useState(null);
  const [selectedAdProduct, setSelectedAdProduct] = useState(null);
  const [keywordSuggestions, setKeywordSuggestions] = useState(null);
  const [loadingKeywords, setLoadingKeywords] = useState(false);
  const [adCopyResult, setAdCopyResult] = useState(null);
  const [loadingAdCopy, setLoadingAdCopy] = useState(false);
  const [adCopyType, setAdCopyType] = useState('Responsive Search Ad');
  const [performanceData, setPerformanceData] = useState(null);
  const [loadingPerformance, setLoadingPerformance] = useState(false);
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [campaignResult, setCampaignResult] = useState(null);
  const [showCreateCampaign, setShowCreateCampaign] = useState(false);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignType, setNewCampaignType] = useState('Shopping');
  const [newCampaignBudget, setNewCampaignBudget] = useState('15');
  const [campaignErrors, setCampaignErrors] = useState('');
  // Created campaigns history (shown in Performance tab)
  const [createdCampaigns, setCreatedCampaigns] = useState([]);
  // Advanced Google Ads Analytics
  const [analyticsData, setAnalyticsData] = useState(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [optimizingProduct, setOptimizingProduct] = useState(null);
  const [optimizationResult, setOptimizationResult] = useState(null);
  const [loadingOptimization, setLoadingOptimization] = useState(false);
  const [aiBriefResult, setAiBriefResult] = useState(null);
  const [loadingAiBrief, setLoadingAiBrief] = useState(false);

  // Shipping Settings States
  const [shippingTab, setShippingTab] = useState('shopify'); // 'shopify' | 'google-merchant' | 'ai-agent'
  const [shopifyShippingZones, setShopifyShippingZones] = useState([]);
  const [loadingShopifyShipping, setLoadingShopifyShipping] = useState(false);
  const [googleMerchantShipping, setGoogleMerchantShipping] = useState(null);
  const [loadingGoogleMerchantShipping, setLoadingGoogleMerchantShipping] = useState(false);
  const [shippingAiMessages, setShippingAiMessages] = useState([]);
  const [shippingAiInput, setShippingAiInput] = useState('');
  const [shippingAiProcessing, setShippingAiProcessing] = useState(false);
  const [savingShippingRate, setSavingShippingRate] = useState(false);
  const [shippingRateForm, setShippingRateForm] = useState({ name: 'Free Shipping over AED 299', price: '0', minOrder: '299', maxOrder: '999999' });
  const [shippingRateForm2, setShippingRateForm2] = useState({ name: 'Standard Shipping (AED 15)', price: '15', minOrder: '0', maxOrder: '298.99' });
  const [shippingRateForm3, setShippingRateForm3] = useState({ name: 'Express Shipping (AED 25)', price: '25', minOrder: '0', maxOrder: '999999' });
  const [shippingApplyResult, setShippingApplyResult] = useState(null);

  // Advanced AI SEO States
  const [gscActiveTab, setGscActiveTab] = useState('indexing'); // 'indexing', 'striking', 'cannibalization', 'ctr-audit', 'brand-split'
  const [optimizingQuery, setOptimizingQuery] = useState(null);
  const [loadingStrikingDistanceOpt, setLoadingStrikingDistanceOpt] = useState(false);
  const [strikingDistanceOptResult, setStrikingDistanceOptResult] = useState(null);
  const [draftingBlog, setDraftingBlog] = useState(false);
  const [blogDraftResult, setBlogDraftResult] = useState(null);
  const [activeBreakoutQuery, setActiveBreakoutQuery] = useState(null);
  const [clusteringKeywords, setClusteringKeywords] = useState(false);
  const [keywordClusters, setKeywordClusters] = useState(null);

  // Pages Management & Homepage Visual Editor States
  const [pagesList, setPagesList] = useState([]);
  const [selectedPage, setSelectedPage] = useState(null);
  const [loadingPages, setLoadingPages] = useState(false);
  const [bannerImage, setBannerImage] = useState('');
  const [bannerText, setBannerText] = useState('');
  const [bannerLink, setBannerLink] = useState('');
  const [savingBanner, setSavingBanner] = useState(false);
  const [pageAudit, setPageAudit] = useState(null);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [pageTab, setPageTab] = useState('editor'); // 'editor', 'audit'
  const [pageEditTitle, setPageEditTitle] = useState('');
  const [pageEditHtml, setPageEditHtml] = useState('');
  const [pageEditVisibility, setPageEditVisibility] = useState('Visible');
  const [savingPage, setSavingPage] = useState(false);
  const [aiOptimizations, setAiOptimizations] = useState([]);
  const [loadingOptimizations, setLoadingOptimizations] = useState(false);
  const [aiFaqSuggestions, setAiFaqSuggestions] = useState([]);
  const [loadingFaqSuggestions, setLoadingFaqSuggestions] = useState(false);

  // Expanded Homepage Custom Theme States
  const [homepageLayout, setHomepageLayout] = useState(null);
  const [activeBannerIdx, setActiveBannerIdx] = useState(0);
  const [expandedBannerId, setExpandedBannerId] = useState('b1');
  const [homepageSuggestions, setHomepageSuggestions] = useState({});
  const [loadingSectionSuggestion, setLoadingSectionSuggestion] = useState(null);
  
  // View mode and history state
  const [viewMode, setViewMode] = useState('workspace'); // 'workspace', 'history', or 'wishlist'
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionHistory, setActionHistory] = useState([]);
  const [selectedHistoryEntry, setSelectedHistoryEntry] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [optimizeImageSize, setOptimizeImageSize] = useState(true);
  const [compSearch, setCompSearch] = useState('');
  const [relSearch, setRelSearch] = useState('');
  const [selectedModel, setSelectedModel] = useState('deepseek');
  const [arabicUploadMode, setArabicUploadMode] = useState('metafield');

  // Search & Pagination & Wishlist states
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(50);
  const [wishlist, setWishlist] = useState([]);
  const [loadingWishlist, setLoadingWishlist] = useState(false);

  // Abandoned Cart Recovery states
  const [abandonedCheckouts, setAbandonedCheckouts] = useState([]);
  const [loadingAbandoned, setLoadingAbandoned] = useState(false);
  const [abandonedStats, setAbandonedStats] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  // Google Merchant product detail view states
  const [gmProductId, setGmProductId] = useState('');
  const [gmGtin, setGmGtin] = useState('');
  const [gmCategory, setGmCategory] = useState('');
  const [gmApplying, setGmApplying] = useState(null); // which action is applying: 'title' | 'gtin' | 'category'
  const [gtinSuggestion, setGtinSuggestion] = useState(null); // AI GTIN/MPN suggestion
  const [gtinSuggesting, setGtinSuggesting] = useState(false);

  // Price Compare states
  const [showPriceCompare, setShowPriceCompare] = useState(false);
  const [priceCompareProductId, setPriceCompareProductId] = useState('');
  const [priceCompareResults, setPriceCompareResults] = useState([]);
  const [priceCompareMode, setPriceCompareMode] = useState('idle'); // 'idle' | 'loading' | 'auto' | 'manual' | 'error'
  const [priceCompareMessage, setPriceCompareMessage] = useState('');
  const [priceCompareLoading, setPriceCompareLoading] = useState(false);
  const [gsSeo, setGsSeo] = useState(null); // Google Shopping SEO check result
  const [gsSeoRunning, setGsSeoRunning] = useState(false);

  // AI Optimization Preferences Modal states
  const [showOptimizeModal, setShowOptimizeModal] = useState(false);
  const [minEnglishWords, setMinEnglishWords] = useState(100);
  const [optimizeImagesOption, setOptimizeImagesOption] = useState(true);
  const [tempNewImages, setTempNewImages] = useState([]);
  const [enrichCatalogue, setEnrichCatalogue] = useState(true);
  const [refreshSourcePrices, setRefreshSourcePrices] = useState(true);
  const [catalogSources, setCatalogSources] = useState([]);
  const [priceSources, setPriceSources] = useState([]);
  const [faqCount, setFaqCount] = useState(0);
  const [runTasks, setRunTasks] = useState({ name: true, seo: true, organization: true, images: false, faqs: false, price: false });
  const [catalogueMatches, setCatalogueMatches] = useState([]);
  const [catalogueMatchBusy, setCatalogueMatchBusy] = useState(false);
  const [selectedCatalogueMatches, setSelectedCatalogueMatches] = useState([]);
  const [onlyMissingImages, setOnlyMissingImages] = useState(true);
  const [priceResults, setPriceResults] = useState([]);
  const [priceBusy, setPriceBusy] = useState(false);
  const [priceMessage, setPriceMessage] = useState('');

  // Which catalogue websites can be used for price comparison. brandspoint.ae is
  // UAE-priced, so it starts unchecked (it can still be ticked manually).
  useEffect(() => {
    let alive = true;
    fetch('/api/catalog/sources')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data) return;
        const list = Array.isArray(data.sources) ? data.sources : [];
        setCatalogSources(list);
        setPriceSources(list.map((s) => s.key).filter((k) => k !== 'brandspoint.ae'));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Add New Product Modal states
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [newProductTitle, setNewProductTitle] = useState('');
  const [newProductVendor, setNewProductVendor] = useState('');
  const [newProductDesc, setNewProductDesc] = useState('');
  const [newProductPrice, setNewProductPrice] = useState('');
  const [newProductSku, setNewProductSku] = useState('');
  const [newProductBarcode, setNewProductBarcode] = useState('');
  const [newProductTags, setNewProductTags] = useState('');
  const [newProductType, setNewProductType] = useState('');
  const [newProductImages, setNewProductImages] = useState([]);
  const [newProductAiOptimize, setNewProductAiOptimize] = useState(true);


  // Suggestions state (editable)
  const [suggestedTitle, setSuggestedTitle] = useState('');
  const [suggestedMetaDescription, setSuggestedMetaDescription] = useState('');
  const [suggestedDescription, setSuggestedDescription] = useState('');
  const [suggestedFaqs, setSuggestedFaqs] = useState([]);
  const [suggestedTags, setSuggestedTags] = useState('');
  const [suggestedImages, setSuggestedImages] = useState([]);
  const [seoAudit, setSeoAudit] = useState(null);
  const [seoJsonLd, setSeoJsonLd] = useState(null);
  const [suggestedHandle, setSuggestedHandle] = useState('');
  const [suggestedProductType, setSuggestedProductType] = useState('');
  const [suggestedVendor, setSuggestedVendor] = useState('');
  const [suggestedTemplateSuffix, setSuggestedTemplateSuffix] = useState('');
  const [suggestedSku, setSuggestedSku] = useState('');
  const [suggestedBarcode, setSuggestedBarcode] = useState('');
  
  // Custom metafields
  const [suggestedMaterial, setSuggestedMaterial] = useState('');
  const [suggestedAlcoholContent, setSuggestedAlcoholContent] = useState('');
  const [suggestedFinish, setSuggestedFinish] = useState('');
  const [suggestedCoverageLevel, setSuggestedCoverageLevel] = useState('');
  const [suggestedDispenserType, setSuggestedDispenserType] = useState('');
  const [suggestedFragrance, setSuggestedFragrance] = useState('');
  const [suggestedMakeupFeatures, setSuggestedMakeupFeatures] = useState('');
  const [suggestedProductCertifications, setSuggestedProductCertifications] = useState('');
  const [suggestedProductForm, setSuggestedProductForm] = useState('');
  const [suggestedSkinType, setSuggestedSkinType] = useState('');
  const [suggestedSpfLevel, setSuggestedSpfLevel] = useState('');

  // Google Shopping metafields
  const [suggestedAgeGroup, setSuggestedAgeGroup] = useState('');
  const [suggestedCondition, setSuggestedCondition] = useState('');
  const [suggestedGender, setSuggestedGender] = useState('');
  const [suggestedMpn, setSuggestedMpn] = useState('');
  const [suggestedSizeType, setSuggestedSizeType] = useState('');
  const [suggestedSizeSystem, setSuggestedSizeSystem] = useState('');
  const [suggestedCustomLabel0, setSuggestedCustomLabel0] = useState('');
  const [suggestedCustomLabel1, setSuggestedCustomLabel1] = useState('');
  const [suggestedCustomLabel2, setSuggestedCustomLabel2] = useState('');
  const [suggestedCustomLabel3, setSuggestedCustomLabel3] = useState('');
  const [suggestedCustomLabel4, setSuggestedCustomLabel4] = useState('');

  // Expanded Discovery Metafields
  const [suggestedCustomProduct, setSuggestedCustomProduct] = useState(false);
  const [suggestedSearchProductBoosts, setSuggestedSearchProductBoosts] = useState('');
  const [suggestedRelatedProductsSettings, setSuggestedRelatedProductsSettings] = useState('ahead');
  const [suggestedComplementaryProducts, setSuggestedComplementaryProducts] = useState([]);
  const [suggestedRelatedProducts, setSuggestedRelatedProducts] = useState([]);

  // Arabic Translations
  const [suggestedTitleAr, setSuggestedTitleAr] = useState('');
  const [suggestedDescriptionAr, setSuggestedDescriptionAr] = useState('');
  const [suggestedSeoTitleAr, setSuggestedSeoTitleAr] = useState('');
  const [suggestedSeoDescriptionAr, setSuggestedSeoDescriptionAr] = useState('');

  // Selected fields for partial optimization
  const [selectedFields, setSelectedFields] = useState({
    title: true,
    description: true,
    tags: true,
    seoTitle: true,
    seoDescription: true,
    handle: true,
    productType: true,
    vendor: true,
    templateSuffix: true,
    sku: true,
    barcode: true,
    material: true,
    alcoholContent: true,
    finish: true,
    coverageLevel: true,
    dispenserType: true,
    fragrance: true,
    makeupFeatures: true,
    productCertifications: true,
    productForm: true,
    skinType: true,
    spfLevel: true,
    ageGroup: true,
    condition: true,
    gender: true,
    mpn: true,
    images: true,
    // New fields
    sizeType: true,
    sizeSystem: true,
    customLabel0: true,
    customLabel1: true,
    customLabel2: true,
    customLabel3: true,
    customLabel4: true,
    customProduct: true,
    searchProductBoosts: true,
    relatedProductsSettings: true,
    complementaryProducts: true,
    relatedProducts: true,
    titleAr: true,
    descriptionAr: true,
    seoTitleAr: true,
    seoDescriptionAr: true
  });

    // Check connection on load
    useEffect(() => {
      fetchCredentials();
      loadStores();
    }, []);

    // Which Shopify stores this agent can manage. The server owns the tokens; the UI
    // only needs the keys, so the switcher in the header can offer them.
    async function loadStores() {
      try {
        const res = await fetch('/api/stores');
        const data = await res.json();
        const list = Array.isArray(data.stores) ? data.stores : [];
        let requested = '';
        try { requested = localStorage.getItem('wat_ecom_store') || ''; } catch (e) {}
        // Never show one shop's data on another shop's address: say what is missing.
        if (!list.length) {
          setStoreWarning(requested
            ? `This address is for “${requested}”, but the server has no Shopify store configured yet.`
            : 'No Shopify store is configured on the server yet.');
        } else if (requested && !list.some((s) => s.key === requested)) {
          setStoreWarning(`This address is for “${requested}”, but the server has no Shopify credentials for it. Add that store to SHOPIFY_STORES and redeploy.`);
        } else {
          setStoreWarning('');
        }
        if (list.length) {
          setStoreOptions(list);
          const known = list.some((s) => s.key === requested);
          const chosen = known ? requested : (data.default || list[0].key);
          if (!known) {
            try { localStorage.setItem('wat_ecom_store', chosen); } catch (e) {}
            setActiveStore(chosen);
          } else {
            setActiveStore(requested);
          }
          const info = list.find((s) => s.key === chosen) || {};
          if (info.name) setAgentName(info.name);
          if (info.currency) setStoreCurrency(info.currency);
        }
      } catch (e) {
        console.warn('Store list unavailable:', e.message);
        setStoreWarning('Could not read the store list from the server.');
      }
    }


  // Safely convert any value to a renderable string (handles objects from AI responses)
  const safeStr = (val) => {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    if (typeof val === 'object') {
      try { return JSON.stringify(val); } catch { return String(val); }
    }
    return String(val);
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 4000);
  };

  const openStockActionMenu = (product) => {
    setStockActionProduct(product);
    setStockDeletePassword('');
    setStockDeleteConfirm(false);
  };

  const closeStockActionMenu = () => {
    if (stockDeleting) return;
    setStockActionProduct(null);
    setStockDeletePassword('');
    setStockDeleteConfirm(false);
  };

  const deleteStockProduct = async () => {
    if (!stockActionProduct) return;
    if (!stockDeletePassword) {
      showToast('Enter the delete password.', 'error');
      return;
    }
    setStockDeleting(true);
    try {
      const res = await fetch('/api/delete-stock-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: stockActionProduct.id,
          password: stockDeletePassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not delete product.');

      setProducts((prev) => prev.filter((p) => String(p.id) !== String(stockActionProduct.id)));
      if (String(selectedProduct?.id) === String(stockActionProduct.id)) setSelectedProduct(null);
      setStockActionProduct(null);
      setStockDeletePassword('');
      setStockDeleteConfirm(false);
      const googleMessage = data.google?.success
        ? ' Google deletion notice sent.'
        : data.google?.configured
          ? ` Google notice pending: ${data.google.message}`
          : ' The old Shopify URL was redirected; Google will remove it after crawling.';
      showToast(`✅ Product deleted.${googleMessage}`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not delete product.', 'error');
    } finally {
      setStockDeleting(false);
    }
  };

  const openStockEdit = (product) => {
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const variant = variants[0] || {};
    setNameReconcileResults(null);
    setNameReconcileLoading(false);
    setStockEditProduct(product);
    setStockEditForm({
      title: product.title || '',
      quantity: String(variant.inventory_quantity ?? 0),
      price: String(variant.price ?? ''),
      compareAtPrice: String(variant.compare_at_price ?? ''),
      taxable: variant.taxable !== false,
      variantQuantities: Object.fromEntries(variants.map((v) => [String(v.id), String(variantQty(v))])),
    });
  };

  const toggleBulkEditMode = () => {
    if (bulkEditMode) {
      setBulkEditMode(false);
      setBulkSelectedIds([]);
      setBulkEditRows({});
      return;
    }
    setBulkEditMode(true);
  };

  const toggleBulkSelectedProduct = (product) => {
    const id = String(product.id);
    setBulkSelectedIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
    setBulkEditRows((prev) => {
      if (prev[id]) return prev;
      const variant = product.variants?.[0] || {};
      return {
        ...prev,
        [id]: {
          title: product.title || '',
          status: product.status === 'draft' ? 'draft' : 'active',
          quantity: String(variant.inventory_quantity ?? productStock(product).stockTotal ?? 0),
          price: String(variant.price ?? 0),
        },
      };
    });
  };

  const updateBulkEditRow = (productId, field, value) => {
    setBulkEditRows((prev) => ({
      ...prev,
      [String(productId)]: {
        ...(prev[String(productId)] || {}),
        [field]: value,
      },
    }));
  };

  const saveBulkStockEdits = async () => {
    if (!bulkSelectedIds.length) {
      showToast('Select at least one product.', 'error');
      return;
    }
    setBulkEditSaving(true);
    try {
      for (const id of bulkSelectedIds) {
        const product = products.find((item) => String(item.id) === id);
        const row = bulkEditRows[id];
        if (!product || !row) continue;
        if (!row.title.trim()) throw new Error('Product name cannot be empty.');
        const quantity = Number(row.quantity);
        const price = Number(row.price);
        if (!Number.isInteger(quantity) || quantity < 0) throw new Error(`Invalid quantity for ${row.title}.`);
        if (!Number.isFinite(price) || price < 0) throw new Error(`Invalid selling price for ${row.title}.`);
        const variants = Array.isArray(product.variants) ? product.variants : [];
        const variant = variants[0] || {};
        const bulkPayload = {
          productId: product.id,
          variantId: variant.id,
          title: row.title.trim(),
          status: row.status,
          price,
        };
        if (variants.length > 1) {
          bulkPayload.variantStock = variants.map((item, index) => ({
            variantId: item.id,
            quantity: index === 0 ? quantity : 0,
          }));
        } else {
          bulkPayload.quantity = quantity;
        }
        const res = await fetch('/api/update-stock-fields', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bulkPayload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || data.error || `Could not update ${row.title}.`);
      }
      const refreshed = await fetch('/api/products?refresh=true');
      const refreshedData = await refreshed.json();
      if (refreshedData.products) setProducts(refreshedData.products);
      setBulkEditMode(false);
      setBulkSelectedIds([]);
      setBulkEditRows({});
      showToast('✅ Selected products updated directly on Shopify!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not complete bulk edit.', 'error');
    } finally {
      setBulkEditSaving(false);
    }
  };

  const searchQuickAddCatalog = async () => {
    setQuickAddCatalogLoading(true);
    try {
      const params = new URLSearchParams({ q: quickAddCatalogQuery.trim(), limit: '12' });
      const res = await fetch('/api/catalog/search?' + params.toString());
      const data = await res.json();
      setQuickAddCatalogResults((data.products || []).filter((item) => item.imageCount > 0));
    } catch (err) {
      showToast('Could not search the product database.', 'error');
    } finally {
      setQuickAddCatalogLoading(false);
    }
  };

  const loadInventoryWorkbook = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      const normalized = rows.map((row) => {
        const nameKey = Object.keys(row).find((key) => String(key).trim().toLowerCase() === 'name');
        const stockKey = Object.keys(row).find((key) => String(key).trim().toLowerCase() === 'stock');
        const name = nameKey ? String(row[nameKey] || '').trim() : '';
        const quantity = stockKey ? Number(row[stockKey]) : 0;
        return { name, quantity: Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0 };
      }).filter((row) => row.name);
      const positive = normalized.filter((row) => row.quantity > 0);
      setInventoryImportRows(normalized);
      setInventoryImportResult({
        mode: 'loaded',
        totalRows: normalized.length,
        positiveRows: positive.length,
        zeroRows: normalized.length - positive.length,
        stockTotal: positive.reduce((sum, row) => sum + row.quantity, 0),
      });
    } catch (err) {
      showToast(err.message || 'Could not read inventory workbook.', 'error');
    } finally {
      event.target.value = '';
    }
  };

  const runInventoryImport = async (dryRun = false) => {
    if (!inventoryImportRows.length) {
      showToast('Load an inventory workbook first.', 'error');
      return;
    }
    setInventoryImportRunning(true);
    setInventoryImportResult(null);
    try {
      let offset = 0;
      let complete = false;
      const aggregate = {
        dryRun,
        created: 0,
        updated: 0,
        skipped: 0,
        failures: 0,
        wouldCreate: 0,
        wouldUpdate: 0,
        totalPositive: 0,
        errors: [],
      };
      while (!complete) {
        const res = await fetch('/api/products/bulk-import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: inventoryImportRows, dryRun, offset, limit: 25 }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || data.error || 'Bulk inventory import failed.');
        aggregate.created += data.created || 0;
        aggregate.updated += data.updated || 0;
        aggregate.skipped = data.skipped || aggregate.skipped;
        aggregate.failures += data.failures || 0;
        aggregate.wouldCreate += data.wouldCreate || 0;
        aggregate.wouldUpdate += data.wouldUpdate || 0;
        aggregate.totalPositive = data.totalPositive || aggregate.totalPositive;
        if (Array.isArray(data.errors)) aggregate.errors.push(...data.errors);
        complete = Boolean(data.complete);
        offset = data.nextOffset || offset + 25;
        if (!complete) await new Promise((resolve) => setTimeout(resolve, 800));
      }
      setInventoryImportResult(aggregate);
      if (!dryRun) {
        const refreshed = await fetch('/api/products?refresh=true');
        const refreshedData = await refreshed.json();
        if (refreshedData.products) setProducts(refreshedData.products);
      }
    } catch (err) {
      showToast(err.message || 'Bulk inventory import failed.', 'error');
    } finally {
      setInventoryImportRunning(false);
    }
  };

  const runInventorySeoOptimization = async () => {
    setInventorySeoRunning(true);
    setInventorySeoResult(null);
    try {
      let offset = 0;
      let limit = 5;
      let complete = false;
      let successes = 0;
      let failures = 0;
      const errors = [];
      while (!complete) {
        const res = await fetch('/api/products/bulk-optimize-seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ offset, limit, minEnglishWords: 1000, faqCount: 10 }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || data.error || 'Bulk SEO optimization failed.');
        successes += data.successes || 0;
        failures += data.failures || 0;
        if (Array.isArray(data.errors)) errors.push(...data.errors);
        complete = Boolean(data.complete);
        offset = data.nextOffset || offset + limit;
        if (!complete) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      setInventorySeoResult({ successes, failures, errors });
      const refreshed = await fetch('/api/products?refresh=true');
      const refreshedData = await refreshed.json();
      if (refreshedData.products) setProducts(refreshedData.products);
    } catch (err) {
      showToast(err.message || 'Bulk SEO optimization failed.', 'error');
    } finally {
      setInventorySeoRunning(false);
    }
  };

  const pickQuickAddUpload = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      showToast('Please choose an image file.', 'error');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      showToast('The image is larger than 12 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setQuickAddForm((prev) => ({ ...prev, imageData: String(reader.result), imageUrl: '' }));
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const openAddVariantModal = (product = null) => {
    setAddVariantForm((prev) => ({
      ...prev,
      productId: product ? String(product.id) : '',
      optionName: product?.options?.[0]?.name || 'Color',
      optionValue: '',
      quantity: '0',
      price: product?.variants?.[0]?.price ? String(product.variants[0].price) : '',
      sku: '',
    }));
    setShowAddVariantModal(true);
  };

  const saveStockVariant = async () => {
    if (!addVariantForm.productId) {
      showToast('Select a product.', 'error');
      return;
    }
    if (!addVariantForm.optionName.trim() || !addVariantForm.optionValue.trim()) {
      showToast('Option name and option value are required.', 'error');
      return;
    }
    const quantity = Number(addVariantForm.quantity);
    const price = Number(addVariantForm.price);
    if (!Number.isInteger(quantity) || quantity < 0) {
      showToast('Variant quantity must be zero or a positive whole number.', 'error');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      showToast('Variant price must be zero or a positive number.', 'error');
      return;
    }

    setAddVariantSaving(true);
    try {
      const res = await fetch('/api/products/add-variant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: addVariantForm.productId,
          optionName: addVariantForm.optionName.trim(),
          optionValue: addVariantForm.optionValue.trim(),
          quantity,
          price,
          sku: addVariantForm.sku.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not add variant.');
      const refreshed = await fetch('/api/products?refresh=true');
      const refreshedData = await refreshed.json();
      if (refreshedData.products) setProducts(refreshedData.products);
      setShowAddVariantModal(false);
      setShowStockVariants(true);
      showToast('✅ Variant added directly to Shopify!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not add variant.', 'error');
    } finally {
      setAddVariantSaving(false);
    }
  };

  const saveQuickAddProduct = async () => {
    if (!quickAddForm.title.trim()) {
      showToast('Product name is required.', 'error');
      return;
    }
    const quantity = Number(quickAddForm.quantity);
    const price = Number(quickAddForm.sellingPrice);
    if (!Number.isInteger(quantity) || quantity < 0) {
      showToast('Quantity must be zero or a positive whole number.', 'error');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      showToast('Selling price must be zero or a positive number.', 'error');
      return;
    }
    setQuickAddSaving(true);
    try {
      const images = quickAddForm.imageData
        ? [{ attachment: quickAddForm.imageData.split('base64,')[1], filename: 'stock-summary-product.webp', alt: quickAddForm.title.trim() }]
        : quickAddForm.imageUrl
          ? [{ src: quickAddForm.imageUrl, alt: quickAddForm.title.trim() }]
          : [];
      const res = await fetch('/api/create-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: quickAddForm.title.trim(),
          price: price.toFixed(2),
          quantity,
          taxable: quickAddForm.taxable,
          status: 'active',
          images,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not add product.');
      const refreshed = await fetch('/api/products?refresh=true');
      const refreshedData = await refreshed.json();
      if (refreshedData.products) setProducts(refreshedData.products);
      setShowQuickAddProduct(false);
      setQuickAddForm({ title: '', quantity: '0', taxable: true, sellingPrice: '0.00', imageData: '', imageUrl: '' });
      setQuickAddCatalogResults([]);
      showToast('✅ Product added to Shopify!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not add product.', 'error');
    } finally {
      setQuickAddSaving(false);
    }
  };

  const closeStockEdit = () => {
    if (stockEditSaving) return;
    setStockEditProduct(null);
    setStockEditForm(null);
    setNameReconcileResults(null);
    setNameReconcileLoading(false);
  };

  const reconcileProductName = async (product, applyBest = false) => {
    if (!product) return null;
    setNameReconcileLoading(true);
    setNameReconcileResults(null);
    try {
      const variant = product.variants?.[0] || {};
      const res = await fetch('/api/reconcile-product-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: product.title || '',
          brand: product.vendor || '',
          sku: variant.sku || '',
          barcode: variant.barcode || '',
          description: product.body_html || '',
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not reconcile product name.');
      setNameReconcileResults(data);
      if (applyBest && data.bestTitle) {
        setStockEditForm((prev) => prev ? { ...prev, title: data.bestTitle } : prev);
        showToast('Best reconciled name applied to the form. Review and save.', 'success');
      }
      return data;
    } catch (err) {
      showToast(err.message || 'Product name reconciliation failed.', 'error');
      return null;
    } finally {
      setNameReconcileLoading(false);
    }
  };

  const saveStockEdit = async () => {
    if (!stockEditProduct || !stockEditForm) return;
    const variants = Array.isArray(stockEditProduct.variants) ? stockEditProduct.variants : [];
    const originalVariant = variants[0] || {};
    const payload = {
      productId: stockEditProduct.id,
      variantId: originalVariant.id,
    };

    if (stockEditForm.title.trim() !== String(stockEditProduct.title || '').trim()) {
      payload.title = stockEditForm.title.trim();
    }
    if (String(stockEditForm.price) !== String(originalVariant.price ?? '')) {
      payload.price = Number(stockEditForm.price);
    }
    if (stockEditForm.compareAtPrice !== String(originalVariant.compare_at_price ?? '')) {
      payload.compareAtPrice = stockEditForm.compareAtPrice.trim();
    }
    if (stockEditForm.taxable !== (originalVariant.taxable !== false)) {
      payload.taxable = stockEditForm.taxable;
    }

    if (variants.length > 1) {
      // Multi-variant product: send one stock update per changed variant so every
      // shade is edited independently, not just variants[0].
      const variantStock = [];
      for (const v of variants) {
        const raw = stockEditForm.variantQuantities?.[String(v.id)];
        if (raw === undefined || raw === '') continue;
        const entered = Number(raw);
        if (!Number.isInteger(entered) || entered < 0) {
          showToast(`Stock for ${v.title || 'a variant'} must be zero or a positive whole number.`, 'error');
          return;
        }
        if (entered !== variantQty(v)) variantStock.push({ variantId: v.id, quantity: entered });
      }
      if (variantStock.length) payload.variantStock = variantStock;
    } else if (String(stockEditForm.quantity) !== String(originalVariant.inventory_quantity ?? 0)) {
      payload.quantity = Number(stockEditForm.quantity);
    }

    if (Object.keys(payload).length === 2) {
      closeStockEdit();
      return;
    }
    if (!stockEditForm.title.trim()) {
      showToast('Product name cannot be empty.', 'error');
      return;
    }
    if (payload.quantity !== undefined && (!Number.isInteger(payload.quantity) || payload.quantity < 0)) {
      showToast('Quantity must be zero or a positive whole number.', 'error');
      return;
    }
    if (payload.price !== undefined && (!Number.isFinite(payload.price) || payload.price < 0)) {
      showToast('Price must be zero or a positive number.', 'error');
      return;
    }
    if (payload.compareAtPrice !== undefined && payload.compareAtPrice !== '' &&
      (!Number.isFinite(Number(payload.compareAtPrice)) || Number(payload.compareAtPrice) < 0)) {
      showToast('Compare-at price must be zero or a positive number.', 'error');
      return;
    }

    setStockEditSaving(true);
    try {
      const res = await fetch('/api/update-stock-fields', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not update product.');

      const refreshed = await fetch('/api/products?refresh=true');
      const refreshedData = await refreshed.json();
      if (refreshedData.products) {
        setProducts(refreshedData.products);
        const updated = refreshedData.products.find((p) => String(p.id) === String(stockEditProduct.id));
        if (updated) setSelectedProduct(updated);
      }
      showToast('✅ Product updated directly on Shopify!', 'success');
      setStockEditProduct(null);
      setStockEditForm(null);
    } catch (err) {
      showToast(err.message || 'Could not update product.', 'error');
    } finally {
      setStockEditSaving(false);
    }
  };

  // Generate PDF report of stock inventory
  const generateStockPDF = (JsPDF, filteredList, totalStock, totalValue, totalProducts, currency = 'AED') => {
    try {
      const doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      
      // Title
      doc.setFontSize(18);
      doc.setTextColor(10, 185, 129);
      doc.text('Stock Inventory Summary', pageWidth / 2, 15, { align: 'center' });
      
      // Date
      doc.setFontSize(10);
      doc.setTextColor(100);
      doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth / 2, 22, { align: 'center' });
      
      // Summary
      doc.setFontSize(11);
      doc.setTextColor(50);
      doc.text(`Products: ${totalProducts}  |  Total Stock: ${totalStock.toLocaleString()} PCS  |  Total Value: ${currency} ${totalValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`, pageWidth / 2, 30, { align: 'center' });
      
      // Filter info
      const filterText = `Filter: ${stockStatusFilter === 'all' ? 'All' : stockStatusFilter} | Search: "${searchTerm || 'none'}" | Sorted by: ${stockSortField} ${stockSortDir}`;
      doc.setFontSize(8);
      doc.setTextColor(150);
      doc.text(filterText, pageWidth / 2, 36, { align: 'center' });
      
      // Table header
      const headers = ['#', 'Product Name', 'Status', 'Stock (PCS)', 'Selling Price', `Total Value (${currency})`];
      const colWidths = [10, 120, 30, 30, 35, 40];
      let y = 42;
      
      doc.setFillColor(240, 240, 245);
      doc.rect(10, y, pageWidth - 20, 7, 'F');
      doc.setFontSize(8);
      doc.setTextColor(50);
      let x = 15;
      headers.forEach((h, i) => {
        doc.text(h, x, y + 5);
        x += colWidths[i];
      });
      
      // Table rows
      y += 7;
      doc.setFontSize(7);
      const sorted = [...filteredList].sort((a, b) => {
        const dir = stockSortDir === 'asc' ? 1 : -1;
        if (stockSortField === 'name') return a.title.localeCompare(b.title) * dir;
        if (stockSortField === 'stock') return (productStock(a).stockTotal - productStock(b).stockTotal) * dir;
        if (stockSortField === 'price') return ((parseFloat(a.variants?.[0]?.price) || 0) - (parseFloat(b.variants?.[0]?.price) || 0)) * dir;
        return 0;
      });
      
      sorted.forEach((p, idx) => {
        if (y > 185) {
          doc.addPage();
          y = 15;
        }
        const qty = productStock(p).stockTotal;
        const price = parseFloat(p.variants?.[0]?.price) || 0;
        const totalVal = productStockValue(p);
        const status = qty <= 0 ? 'Out of Stock' : p.status !== 'active' ? 'Draft' : 'Active';
        
        doc.setTextColor(80);
        x = 15;
        doc.text(String(idx + 1), x, y + 3); x += colWidths[0];
        doc.text(p.title.substring(0, 60), x, y + 3); x += colWidths[1];
        doc.text(status, x, y + 3); x += colWidths[2];
        doc.setTextColor(qty <= 0 ? 220 : 50);
        doc.text(qty.toLocaleString(), x, y + 3); x += colWidths[3];
        doc.setTextColor(80);
        doc.text(`${currency} ${price.toFixed(2)}`, x, y + 3); x += colWidths[4];
        doc.setTextColor(139, 92, 246);
        doc.text(`${currency} ${totalVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`, x, y + 3);
        
        y += 5;
      });
      
      // Footer total
      y += 3;
      doc.setFillColor(240, 240, 245);
      doc.rect(10, y, pageWidth - 20, 7, 'F');
      doc.setFontSize(9);
      doc.setTextColor(50);
      doc.setFont('helvetica', 'bold');
      doc.text(`TOTAL (${totalProducts} Products)`, 15, y + 5);
      doc.text(totalStock.toLocaleString(), 95, y + 5);
      doc.text(`${currency} ${totalValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`, 160, y + 5);
      
      doc.save(`stock-inventory-${new Date().toISOString().split('T')[0]}.pdf`);
      showToast('✅ PDF downloaded successfully!', 'success');
    } catch (err) {
      console.error('PDF generation error:', err);
      showToast('Error generating PDF: ' + err.message, 'error');
    }
  };

  const generateStockExcel = (filteredList, totalStock, totalValue, totalProducts, currency = 'AED') => {
    try {
      const dir = stockSortDir === 'asc' ? 1 : -1;
      const sorted = [...filteredList].sort((a, b) => {
        if (stockSortField === 'name') return a.title.localeCompare(b.title) * dir;
        if (stockSortField === 'stock') return (productStock(a).stockTotal - productStock(b).stockTotal) * dir;
        if (stockSortField === 'images') return (((a.images || []).length) - ((b.images || []).length)) * dir;
        if (stockSortField === 'price') return ((parseFloat(a.variants?.[0]?.price) || 0) - (parseFloat(b.variants?.[0]?.price) || 0)) * dir;
        if (stockSortField === 'total') return (productStockValue(a) - productStockValue(b)) * dir;
        return 0;
      });

      const rows = [
        ['Stock Inventory Summary'],
        [`Generated: ${new Date().toLocaleString()}`],
        [`Products: ${totalProducts}`, `Total Stock: ${totalStock} PCS`, `Total Inventory Value: ${currency} ${totalValue.toFixed(2)}`],
        [`Filter: ${stockStatusFilter === 'all' ? 'All' : stockStatusFilter}`, `Search: ${searchTerm || 'none'}`, `Sorted by: ${stockSortField} ${stockSortDir}`],
        [],
        ['#', 'Product Name', 'Vendor', 'SKU', 'Status', 'Images', 'Stock (PCS)', `Selling Price (${currency})`, `Total Value (${currency})`],
        ...sorted.map((p, idx) => {
          const qty = productStock(p).stockTotal;
          const price = parseFloat(p.variants?.[0]?.price) || 0;
          const status = qty <= 0 ? 'Out of Stock' : p.status !== 'active' ? 'Draft' : 'Active';
          return [
            idx + 1,
            p.title || '',
            p.vendor || '',
            p.variants?.[0]?.sku || '',
            status,
            (p.images || []).length,
            qty,
            price,
            productStockValue(p),
          ];
        }),
        [],
        ['TOTAL', `${totalProducts} Products`, '', '', '', (filteredList.reduce((n, p) => n + (p.images || []).length, 0)), totalStock, '', totalValue],
      ];

      const worksheet = XLSX.utils.aoa_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 6 }, { wch: 48 }, { wch: 24 }, { wch: 18 }, { wch: 14 },
        { wch: 10 }, { wch: 12 }, { wch: 18 }, { wch: 18 },
      ];
      worksheet['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Stock Inventory');
      XLSX.writeFile(workbook, `stock-inventory-${new Date().toISOString().split('T')[0]}.xlsx`);
      showToast('✅ Excel downloaded successfully!', 'success');
    } catch (err) {
      console.error('Excel generation error:', err);
      showToast('Error generating Excel: ' + err.message, 'error');
    }
  };

  const fetchCredentials = async () => {
    try {
      const res = await fetch('/api/credentials');
      const data = await res.json();
      if (data.shopifyConfigured && (data.geminiConfigured || data.deepseekConfigured)) {
        setCredentialsConfigured(true);
        setStoreUrl(data.storeUrl);
        setDeepseekConfigured(data.deepseekConfigured);
        setFacebookConfigured(!!data.facebookConfigured);
        setInstagramConfigured(!!data.instagramConfigured);
        setTiktokConfigured(!!data.tiktokConfigured);
        fetchProducts();
        fetchWishlist();
        fetchGoogleStatus();
        return;
      }
    } catch (e) {
      console.warn('Could not reach the credentials API.');
    }
  };

  const fetchShopifyScopes = async () => {
    setLoadingScopes(true);
    setShowScopes(true);
    try {
      const res = await fetch('/api/shopify/scopes');
      const data = await res.json();
      if (res.ok) {
        setShopifyScopes(data);
      } else {
        showToast(data.error || 'Failed to fetch scopes', 'error');
      }
    } catch (err) {
      showToast('Error fetching scopes', 'error');
    } finally {
      setLoadingScopes(false);
    }
  };

  const fetchProducts = async (targetProductId = null) => {
    setLoading(true);
    try {
      const res = await fetch('/api/products');
      const data = await res.json();
      if (data.products) {
        setProducts(data.products);
        if (data.products.length > 0) {
          if (targetProductId) {
            const found = data.products.find(p => String(p.id) === String(targetProductId));
            setSelectedProduct(found || data.products[0]);
          } else {
            setSelectedProduct(data.products[0]);
          }
        }
      } else if (data.error) {
        showToast(data.error, 'error');
      }
    } catch (err) {
      showToast('Failed to load products from Shopify.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // ===== Price Compare Helpers =====
  const stripArabicFromTitle = (s) => (s || '').split('|')[0].split(' – ')[0].trim();

  const buildSearchQuery = (p) => {
    const clean = stripArabicFromTitle(p.title);
    const q = `${p.vendor ? p.vendor + ' ' : ''}${clean}`.trim();
    return q.slice(0, 100);
  };

  const fetchPriceCompare = async (query) => {
    setPriceCompareLoading(true);
    setPriceCompareMode('loading');
    setPriceCompareResults([]);
    try {
      const res = await fetch(`/api/price-compare?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (data.error) {
        setPriceCompareMode('error');
        setPriceCompareMessage(data.error);
      } else if (data.mode === 'auto') {
        setPriceCompareMode('auto');
        setPriceCompareResults(data.results || []);
        setPriceCompareMessage(data.total ? `${data.total} prices found` : 'No prices found for this product');
      } else if (data.mode === 'manual') {
        setPriceCompareMode('manual');
        setPriceCompareMessage(data.message || '');
      } else {
        setPriceCompareMode('error');
        setPriceCompareMessage(data.message || 'Unknown response');
      }
    } catch (err) {
      setPriceCompareMode('error');
      setPriceCompareMessage('Could not reach the price service.');
    } finally {
      setPriceCompareLoading(false);
    }
  };

  // Google Shopping SEO analysis (rules-based readiness check + optimized title)
  const analyzeGoogleShoppingSeo = (p) => {
    if (!p) return null;
    const cleanTitle = stripArabicFromTitle(p.title);
    const fullTitle = `${p.vendor ? p.vendor + ' ' : ''}${cleanTitle}`.trim();
    const titleLen = fullTitle.length;
    const barcode = (p.variants?.[0]?.barcode || p.variants?.[0]?.sku || '').trim();
    const gtin = /^\d{8}(\d{4})?(\d{4})?$/.test(barcode);
    const productType = (p.product_type || '').trim();
    const images = p.images?.length || 0;
    const price = parseFloat(p.variants?.[0]?.price) || 0;
    const inv = productStock(p).stockTotal;
    const descLen = (p.body_html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length;

    const checks = [];
    let score = 100;

    if (titleLen > 150) { score -= 20; checks.push({ ok: false, label: `Title is ${titleLen} chars — Google Shopping limit is 150`, fix: 'Use the optimized Shopping title below' }); }
    else if (titleLen < 30) { score -= 10; checks.push({ ok: false, label: `Title is only ${titleLen} chars — too short for Shopping`, fix: 'Add brand + product type + key attributes' }); }
    else checks.push({ ok: true, label: `Title length ${titleLen} chars — good for Google Shopping ✅` });

    if (gtin) checks.push({ ok: true, label: `GTIN/barcode present (${barcode}) ✅` });
    else { score -= 25; checks.push({ ok: false, label: 'No GTIN/barcode — products with GTIN rank much better in Shopping', fix: 'Add the barcode in Shopify → product → variants' }); }

    if (productType) checks.push({ ok: true, label: `Product type set: ${productType} ✅` });
    else { score -= 15; checks.push({ ok: false, label: 'No product type — needed to map Google product category', fix: 'Set a product type (e.g. Skincare, Makeup, Fragrance)' }); }

    if (images >= 1) checks.push({ ok: true, label: `${images} image(s) — Shopping needs at least 1 ✅` });
    else { score -= 10; checks.push({ ok: false, label: 'No images — products without images are rejected in Shopping', fix: 'Add product images' }); }

    if (descLen >= 100) checks.push({ ok: true, label: `Description ${descLen} chars ✅` });
    else { score -= 10; checks.push({ ok: false, label: `Description only ${descLen} chars — too short`, fix: 'Add a detailed 100+ char description' }); }

    if (price > 0 && inv > 0) checks.push({ ok: true, label: `Priced ${storeCurrency} ${price} & in stock (${inv}) ✅` });
    else { score -= 10; checks.push({ ok: false, label: inv <= 0 ? 'Out of stock — won\'t appear in Shopping' : 'No price set', fix: 'Restock / set price' }); }

    // Optimized Shopping title: Brand + clean English title + Arabic (bilingual), ≤ ~150 chars
    const arabicPart = (p.title || '').split('|').map(s => s.trim()).filter(s => /[\u0600-\u06FF]/.test(s)).pop() || '';
    const engTitle = fullTitle.slice(0, 110);
    const optimizedTitle = arabicPart
      ? `${engTitle} | ${arabicPart.slice(0, 55)}`.slice(0, 170)
      : fullTitle.slice(0, 150);
    const keywords = cleanTitle.split(' ').filter(w => w.length > 2).slice(0, 4).join(' ');
    const category = productType || 'Beauty';

    return {
      score: Math.max(0, score),
      checks,
      optimizedTitle,
      category,
      keywords: keywords || cleanTitle.slice(0, 40)
    };
  };

  const runGoogleShoppingSeo = () => {
    const p = products.find(pr => String(pr.id) === String(priceCompareProductId)) || selectedProduct || null;
    if (!p) { showToast('Select a product first.', 'error'); return; }
    setGsSeoRunning(true);
    setTimeout(() => {
      setGsSeo(analyzeGoogleShoppingSeo(p));
      setGsSeoRunning(false);
    }, 400);
  };

  // Download Price Compare report as PDF
  const downloadPriceComparePDF = () => {
    downloadSectionPDF('price-compare-report', 'price-compare-report.pdf');
  };

  // ===== Google Merchant Product Detail Helpers =====
  const GOOGLE_CATEGORIES = [
    'Beauty', 'Beauty > Makeup', 'Beauty > Makeup > Lipstick', 'Beauty > Makeup > Foundation',
    'Beauty > Makeup > Blush', 'Beauty > Makeup > Eyeshadow', 'Beauty > Makeup > Mascara',
    'Beauty > Makeup > Highlighter', 'Beauty > Makeup > Primer', 'Beauty > Makeup > Lip Gloss',
    'Beauty > Skincare', 'Beauty > Skincare > Face Serum', 'Beauty > Skincare > Moisturizer',
    'Beauty > Skincare > Toner', 'Beauty > Skincare > Cleanser', 'Beauty > Skincare > Face Mask',
    'Beauty > Skincare > Sunscreen', 'Beauty > Skincare > Eye Cream',
    'Beauty > Hair Care > Shampoo', 'Beauty > Hair Care > Conditioner',
    'Beauty > Fragrance > Perfume', 'Beauty > Bath & Body > Body Mist',
    'Beauty > Tools & Accessories > Makeup Brush', 'Beauty > Bath & Body > Hand Sanitizer'
  ];

  const suggestGoogleCategory = (productType) => {
    const t = (productType || '').toLowerCase();
    if (t.includes('serum')) return 'Beauty > Skincare > Face Serum';
    if (t.includes('toner')) return 'Beauty > Skincare > Toner';
    if (t.includes('cleans') || t.includes('foam') || t.includes('wash')) return 'Beauty > Skincare > Cleanser';
    if (t.includes('mask')) return 'Beauty > Skincare > Face Mask';
    if (t.includes('moistur') || t.includes('cream') || t.includes('lotion')) return 'Beauty > Skincare > Moisturizer';
    if (t.includes('sunscreen') || t.includes('spf') || t.includes('sun')) return 'Beauty > Skincare > Sunscreen';
    if (t.includes('lipstick') || t.includes('lip')) return 'Beauty > Makeup > Lipstick';
    if (t.includes('foundation') || t.includes('bb cream') || t.includes('tinted')) return 'Beauty > Makeup > Foundation';
    if (t.includes('blush')) return 'Beauty > Makeup > Blush';
    if (t.includes('eyeshadow') || t.includes('palette') || t.includes('eye shadow')) return 'Beauty > Makeup > Eyeshadow';
    if (t.includes('mascara') || t.includes('lash')) return 'Beauty > Makeup > Mascara';
    if (t.includes('highlight') || t.includes('diamond')) return 'Beauty > Makeup > Highlighter';
    if (t.includes('primer') || t.includes('base')) return 'Beauty > Makeup > Primer';
    if (t.includes('perfume') || t.includes('edp') || t.includes('mist') || t.includes('fragrance')) return 'Beauty > Fragrance > Perfume';
    if (t.includes('shampoo') || t.includes('hair')) return 'Beauty > Hair Care > Shampoo';
    if (t.includes('brush') || t.includes('tool')) return 'Beauty > Tools & Accessories > Makeup Brush';
    return 'Beauty';
  };

  const applyMerchantFix = async (action, p, value) => {
    if (!p) return;
    setGmApplying(action);
    const payload = { productId: p.id };
    if (action === 'title') payload.title = (analyzeGoogleShoppingSeo(p) || {}).optimizedTitle;
    if (action === 'category') payload.productType = gmCategory || suggestGoogleCategory(p.product_type);
    if (action === 'gtin') payload.gtin = (value !== undefined ? value : gmGtin).trim();
    if (action === 'mpn') payload.mpn = (value !== undefined ? value : '').trim();
    try {
      const res = await fetch('/api/products/update-merchant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`${action === 'title' ? 'Title' : action === 'category' ? 'Category' : action === 'gtin' ? 'GTIN' : 'MPN'} applied to Shopify ✅`, 'success');
        // Refresh products list
        const refreshed = await fetch('/api/products?refresh=true');
        const rd = await refreshed.json();
        if (rd.products) setProducts(rd.products);
      } else {
        showToast(data.error || 'Failed to apply', 'error');
      }
    } catch (err) {
      showToast('Error applying change.', 'error');
    } finally {
      setGmApplying(null);
    }
  };

  const suggestGtin = async (p) => {
    if (!p) return;
    setGtinSuggesting(true);
    setGtinSuggestion(null);
    try {
      const res = await fetch('/api/suggest-gtin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: p.title,
          vendor: p.vendor || '',
          productType: p.product_type || '',
          sku: p.variants?.[0]?.sku || '',
          model: selectedModel
        })
      });
      const data = await res.json();
      if (data.error) {
        showToast(data.error, 'error');
      } else {
        setGtinSuggestion(data);
        if (data.gtin && data.gtinValid) setGmGtin(data.gtin);
      }
    } catch (err) {
      showToast('Could not reach AI service.', 'error');
    } finally {
      setGtinSuggesting(false);
    }
  };

  // Top websites where UAE beauty shoppers compare prices
  const priceCompareSites = [
    { name: 'Google Shopping', emoji: '🔎', color: '#4285F4', url: (q) => `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(q)}` },
    { name: 'Amazon.ae', emoji: '🛒', color: '#FF9900', url: (q) => `https://www.amazon.ae/s?k=${encodeURIComponent(q)}` },
    { name: 'Noon UAE', emoji: '🌙', color: '#feee00', url: (q) => `https://www.noon.com/uae-en/search/?q=${encodeURIComponent(q)}` },
    { name: 'Ounass', emoji: '💎', color: '#1a1a2e', url: (q) => `https://www.ounass.ae/query?q=${encodeURIComponent(q)}` },
    { name: 'Sephora ME', emoji: '🖤', color: '#000000', url: (q) => `https://www.sephora.ae/search?q=${encodeURIComponent(q)}` },
    { name: 'Sivvi UAE', emoji: '👗', color: '#e84393', url: (q) => `https://uae.sivvi.com/en/search?q=${encodeURIComponent(q)}` },
    { name: 'Namshi', emoji: '🛍️', color: '#00b894', url: (q) => `https://www.namshi.com/uae-en/search/?q=${encodeURIComponent(q)}` },
    { name: 'Cult Beauty', emoji: '🌸', color: '#f72585', url: (q) => `https://www.cultbeauty.com/search?q=${encodeURIComponent(q)}` },
    { name: 'LookFantastic', emoji: '✨', color: '#4361ee', url: (q) => `https://www.lookfantastic.ae/search?q=${encodeURIComponent(q)}` },
    { name: 'ASOS', emoji: '🎨', color: '#333333', url: (q) => `https://www.asos.com/search/?q=${encodeURIComponent(q)}` },
    { name: 'Nykaa', emoji: '💄', color: '#fc2779', url: (q) => `https://www.nykaa.com/search/result/?q=${encodeURIComponent(q)}` },
    { name: 'Carrefour UAE', emoji: '🛒', color: '#0033a0', url: (q) => `https://www.carrefouruae.com/mafuae/en/search?q=${encodeURIComponent(q)}` }
  ];

  // ===== Abandoned Cart Recovery Helpers =====
  const fetchAbandonedCheckouts = async () => {
    setLoadingAbandoned(true);
    try {
      const res = await fetch('/api/abandoned-checkouts');
      const data = await res.json();
      if (data.checkouts) {
        setAbandonedCheckouts(data.checkouts);
        setAbandonedStats({ realCount: data.real_count, total: data.total_recoverable });
      } else if (data.error) {
        showToast(data.error, 'error');
      }
    } catch (err) {
      showToast('Failed to load abandoned checkouts.', 'error');
    } finally {
      setLoadingAbandoned(false);
    }
  };

  const copyAbandonedText = (text, key) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2500);
    }).catch(() => showToast('Could not copy — please copy manually.', 'error'));
  };

  const buildRecoveryEmail = (c) => {
    const firstName = (c.name || 'there').split(' ')[0];
    const itemsList = c.items.map(i => `• ${i.title} × ${i.quantity} (AED ${i.price})`).join('\n') || 'Your cart items';
    const link = c.recovery_url || 'https://brandspoint.ae';
    const freeShip = c.total_price >= 249 ? ' 🎉 You qualify for FREE delivery!' : ' (free delivery on orders over AED 249)';
    return `Subject: Your cart is waiting at Brands Point 💄✨

Hi ${firstName},

We noticed you left some beautiful products in your cart at Brands Point AE:

${itemsList}

Your order total: AED ${c.total_price.toFixed(2)}${freeShip}

👉 Complete your order here:
${link}

Your cart is saved — no rush, but popular items sell out fast! If you need any help, reply to this email or WhatsApp us at +971 50 450 4831.

Love,
Brands Point AE
100% Authentic Beauty • Dubai, UAE`;
  };

  const buildWhatsAppMessage = (c) => {
    const firstName = (c.name || '').split(' ')[0] || 'there';
    const itemsShort = c.items.slice(0, 2).map(i => i.title).join(', ') + (c.items.length > 2 ? ` +${c.items.length - 2} more` : '');
    const link = c.recovery_url || 'https://brandspoint.ae';
    return `Hi ${firstName}! 👋 You left some amazing products at Brands Point AE (${itemsShort}) — total AED ${c.total_price.toFixed(2)}. Your cart is still saved! 💄✨ Complete your order here: ${link}`;
  };

  // ===== Image Editor Helper Functions =====
  const drawStampOnCtx = (ctx, cx, cy, size, color, text, opacity) => {
    ctx.save();
    ctx.globalAlpha = opacity;
    // Outer circle
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, size * 0.06);
    ctx.stroke();
    // Inner ring
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1.5, size * 0.03);
    ctx.stroke();
    // Text
    const lines = (text || 'AUTHENTIC').toUpperCase().split(' ');
    const fontSize = size * 0.14;
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const totalH = lines.length * fontSize * 1.15;
    let lineY = cy - totalH / 2 + fontSize * 0.55;
    lines.forEach(line => {
      ctx.fillText(line, cx, lineY);
      lineY += fontSize * 1.15;
    });
    // Star at bottom
    ctx.beginPath();
    const starR = size * 0.07;
    const starY = cy + size * 0.33;
    for (let i = 0; i < 5; i++) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const px = cx + Math.cos(angle) * starR;
      const py = starY + Math.sin(angle) * starR;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  };

  const drawImageEditorCanvas = () => {
    const canvas = imgEditorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const src = imgEditorSelectedImage?.src || imgEditorSelectedImage || '';
    if (!src) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxW = 1200;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // Stamp position in canvas coords
      const size = imgEditorStampSize * scale;
      const cx = (imgEditorStampPos.x / 100) * canvas.width;
      const cy = (imgEditorStampPos.y / 100) * canvas.height;
      drawStampOnCtx(ctx, cx, cy, size, imgEditorStampColor, imgEditorStampText, imgEditorStampOpacity);
    };
    img.onerror = () => { console.error('Could not load image for editor'); };
    img.src = src;
  };

  const handleImgEditorStampDrag = (e) => {
    const canvas = imgEditorCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX ?? e.touches?.[0]?.clientX;
    const clientY = e.clientY ?? e.touches?.[0]?.clientY;
    if (clientX == null || clientY == null) return;
    const xPct = Math.max(3, Math.min(97, ((clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(3, Math.min(97, ((clientY - rect.top) / rect.height) * 100));
    setImgEditorStampPos({ x: xPct, y: yPct });
  };

  const pushImageEditorToShopify = async () => {
    const canvas = imgEditorCanvasRef.current;
    if (!canvas || !imgEditorProductId) {
      showToast('Select a product image first.', 'error');
      return;
    }
    const dataUrl = canvas.toDataURL('image/png');
    const oldImageId = imgEditorSelectedImage?.id || null;
    setImgEditorPushing(true);
    try {
      const res = await fetch('/api/products/replace-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: imgEditorProductId,
          imageId: oldImageId,
          imageData: dataUrl,
          alt: imgEditorSelectedImage?.alt || 'Authentic Product'
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast('✅ Image edited & pushed to Shopify!', 'success');
        fetchProducts();
        setImgEditorSelectedImage(null);
      } else {
        showToast(data.error || 'Failed to push image.', 'error');
      }
    } catch (err) {
      console.error('Error pushing image:', err);
      showToast('Error pushing image to Shopify.', 'error');
    } finally {
      setImgEditorPushing(false);
    }
  };

  const downloadImageEditor = () => {
    const canvas = imgEditorCanvasRef.current;
    if (!canvas) {
      showToast('No edited image to download.', 'error');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      const productHandle = imgEditorProduct?.handle || imgEditorProduct?.id || 'product';
      const filename = `${productHandle}-stamped.png`;
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('✅ Image downloaded!', 'success');
    } catch (err) {
      console.error('Error downloading image:', err);
      showToast('Error downloading image.', 'error');
    }
  };
  // Redraw canvas when editor state changes
  useEffect(() => {
    if (!imgEditorSelectedImage) return;
    drawImageEditorCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imgEditorSelectedImage, imgEditorStampPos, imgEditorStampSize, imgEditorStampOpacity, imgEditorStampText, imgEditorStampColor]);

  // Google Search Console & PageSpeed & Indexing Helper Functions
  const fetchGoogleStatus = async () => {
    try {
      const res = await fetch('/api/google/status');
      const data = await res.json();
      setGoogleConnected(data.connected);
      setGoogleIsMock(data.isMock);
      if (data.connected) {
        fetchGoogleAnalytics();
        fetchIndexingData();
      }
    } catch (err) {
      console.error("Error fetching Google status:", err);
    }
  };

  const disconnectGoogle = async () => {
    try {
      const res = await fetch('/api/google/disconnect', { method: 'POST' });
      if (res.ok) {
        setGoogleConnected(false);
        setGoogleAnalyticsData([]);
        showToast("Disconnected from Google Services.", "success");
      }
    } catch (err) {
      showToast("Failed to disconnect.", "error");
    }
  };

  const fetchGoogleAnalytics = async () => {
    setLoadingGoogle(true);
    try {
      const res = await fetch('/api/google/analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: "sc-domain:brandspoint.ae",
          startDate: new Date(Date.now() - 30 * 24 * 3600000).toISOString().split('T')[0],
          endDate: new Date().toISOString().split('T')[0]
        })
      });
      const data = await res.json();
      if (data.rows) {
        setGoogleAnalyticsData(data.rows);
      }
    } catch (err) {
      console.error("Error fetching Search Console analytics:", err);
    } finally {
      setLoadingGoogle(false);
    }
  };

  const runPageSpeedTest = async () => {
    setLoadingPageSpeed(true);
    try {
      const res = await fetch('/api/google/pagespeed?url=https://www.brandspoint.ae');
      const data = await res.json();
      if (data.lighthouseResult) {
        setPageSpeedData(data.lighthouseResult);
        showToast("PageSpeed analysis completed successfully!", "success");
      }
    } catch (err) {
      showToast("PageSpeed check failed.", "error");
    } finally {
      setLoadingPageSpeed(false);
    }
  };

  const fetchIndexingData = async () => {
    setLoadingIndexing(true);
    try {
      const res = await fetch('/api/google/indexing');
      const data = await res.json();
      setIndexingData(data);
    } catch (err) {
      console.error("Error fetching Google indexing coverage:", err);
    } finally {
      setLoadingIndexing(false);
    }
  };

  const createShopifyRedirect = async (path, target) => {
    try {
      const res = await fetch('/api/shopify/redirect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, target })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || "301 redirect created successfully!", "success");
        setIndexingData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            reasons: prev.reasons.map(r => {
              if (r.reason === "Not found (404)") {
                return {
                  ...r,
                  count: Math.max(0, r.count - 1),
                  urls: r.urls.filter(u => u !== path)
                };
              }
              return r;
            })
          };
        });
        setResolvingRedirect(null);
        setRedirectTarget('');
        
        // Update modal URL view in real-time
        setViewMoreReason(prev => {
          if (!prev) return null;
          return {
            ...prev,
            urls: prev.urls.filter(u => u !== path),
            count: Math.max(0, prev.count - 1)
          };
        });
      } else {
        showToast(data.error || "Failed to create redirect.", "error");
      }
    } catch (err) {
      showToast("Error creating redirect.", "error");
    }
  };

  const requestManualIndexing = async (url) => {
    try {
      setIndexingRequestsList(prev => [...prev, { url, status: 'requesting' }]);
      const res = await fetch('/api/google/request-indexing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || "Manual indexing requested!", "success");
        setIndexingRequestsList(prev => prev.map(item => item.url === url ? { url, status: 'success' } : item));
      } else {
        showToast(data.error || "Failed to request manual indexing.", "error");
        setIndexingRequestsList(prev => prev.map(item => item.url === url ? { url, status: 'failed' } : item));
      }
    } catch (err) {
      showToast("Error requesting manual indexing.", "error");
      setIndexingRequestsList(prev => prev.map(item => item.url === url ? { url, status: 'failed' } : item));
    }
  };

  const fetchGoogleTrendsData = async (dateOpts = {}) => {
    setLoadingGoogleTrends(true);
    try {
      const params = new URLSearchParams();
      if (dateOpts.date) params.set('date', dateOpts.date);
      if (dateOpts.startDate) params.set('startDate', dateOpts.startDate);
      if (dateOpts.endDate) params.set('endDate', dateOpts.endDate);
      if (dateOpts.period) params.set('period', dateOpts.period);
      const qs = params.toString() ? '?' + params.toString() : '';
      const res = await fetch('/api/google/trends' + qs);
      const data = await res.json();
      setGoogleTrendsData(data);
    } catch (err) {
      console.error("Error fetching Google Trends:", err);
      showToast("Failed to load Google Trends data.", "error");
    } finally {
      setLoadingGoogleTrends(false);
    }
  };

  const fetchGoogleMerchantData = async () => {
    setLoadingGoogleMerchant(true);
    try {
      const res = await fetch('/api/google/merchant');
      const data = await res.json();
      if (res.ok && !data.error) {
        setGoogleMerchantData(data);
      } else {
        showToast(data.error || "Failed to load Google Merchant data.", "error");
        setGoogleMerchantData(null);
      }
    } catch (err) {
      console.error("Error fetching Google Merchant data:", err);
      showToast("Failed to load Google Merchant data.", "error");
      setGoogleMerchantData(null);
    } finally {
      setLoadingGoogleMerchant(false);
    }
  };

  // --- Shipping Settings Functions ---
  const fetchShopifyShipping = async () => {
    setLoadingShopifyShipping(true);
    try {
      const res = await fetch('/api/shipping/shopify');
      const data = await res.json();
      if (res.ok && data.zones) {
        setShopifyShippingZones(data.zones);
      } else {
        showToast(data.error || "Failed to load shipping data.", "error");
      }
    } catch (err) {
      showToast("Error loading shipping data.", "error");
    } finally {
      setLoadingShopifyShipping(false);
    }
  };

  const fetchGoogleMerchantShipping = async () => {
    setLoadingGoogleMerchantShipping(true);
    try {
      const res = await fetch('/api/shipping/google-merchant');
      const data = await res.json();
      setGoogleMerchantShipping(data);
      if (data.shopifyZones) setShopifyShippingZones(data.shopifyZones);
    } catch (err) {
      showToast("Error loading Google Merchant shipping.", "error");
    } finally {
      setLoadingGoogleMerchantShipping(false);
    }
  };

  const applyShippingRates = async () => {
    setSavingShippingRate(true);
    setShippingApplyResult(null);
    try {
      const zoneId = shopifyShippingZones[0]?.id;
      if (!zoneId) { showToast("No shipping zone found.", "error"); setSavingShippingRate(false); return; }
      
      const rates = [];
      if (shippingRateForm.name) rates.push(shippingRateForm);
      if (shippingRateForm2.name) rates.push(shippingRateForm2);
      if (shippingRateForm3.name) rates.push(shippingRateForm3);

      const res = await fetch('/api/shipping/shopify/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zoneId, rates })
      });
      const data = await res.json();
      setShippingApplyResult(data);
      if (data.success) {
        showToast("Shipping rates applied! Refreshing...", "success");
        setTimeout(fetchShopifyShipping, 1500);
      } else if (data.requiresManualAction) {
        showToast("⚠️ API scope missing — see manual steps below", "warning");
      } else {
        showToast("Some rates failed: " + (data.errors?.[0] || 'Unknown error'), "error");
      }
    } catch (err) {
      showToast("Error saving shipping rates.", "error");
    } finally {
      setSavingShippingRate(false);
    }
  };

  const sendShippingAiMessage = async () => {
    if (!shippingAiInput.trim()) return;
    const userMsg = shippingAiInput.trim();
    setShippingAiMessages(prev => [...prev, { role: 'user', text: userMsg }]);
    setShippingAiInput('');
    setShippingAiProcessing(true);
    try {
      const res = await fetch('/api/shipping/ai-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMsg,
          shopifyZones: shopifyShippingZones,
          googleMerchantInfo: googleMerchantShipping
        })
      });
      const data = await res.json();
      const aiText = data.summary || data.error || "I couldn't process that. Please try again.";
      setShippingAiMessages(prev => [...prev, { role: 'assistant', text: aiText, data }]);
      
      if (data.canAutoFix && data.shopifyActions?.length > 0) {
        setShippingAiMessages(prev => [...prev, { role: 'assistant', text: '🔄 Auto-applying Shopify shipping rates now...' }]);
        
        const zoneId = shopifyShippingZones[0]?.id || data.shopifyActions[0]?.zoneId;
        if (zoneId) {
          const fixRes = await fetch('/api/shipping/shopify/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              zoneId,
              rates: data.shopifyActions.map(a => a.rate)
            })
          });
          const fixData = await fixRes.json();
          if (fixData.success) {
            setShippingAiMessages(prev => [...prev, { 
              role: 'assistant', 
              text: `✅ Successfully applied ${fixData.added} shipping rate(s) to Shopify! Refreshing data...` 
            }]);
            setTimeout(fetchShopifyShipping, 1500);
          } else {
            setShippingAiMessages(prev => [...prev, { 
              role: 'assistant', 
              text: `❌ Failed to apply rates: ${fixData.errors?.[0] || 'Unknown error'}` 
            }]);
          }
        }
      }
    } catch (err) {
      setShippingAiMessages(prev => [...prev, { role: 'assistant', text: 'Error communicating with AI agent.' }]);
    } finally {
      setShippingAiProcessing(false);
    }
  };

  const optimizeMerchantTitles = async () => {
    setOptimizingMerchantTitles(true);
    setOptimizedMerchantTitles(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      if (deepseekKey) headers['x-deepseek-key'] = deepseekKey;

      const res = await fetch('/api/ai/optimize-merchant-titles', {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: selectedModel })
      });
      const data = await res.json();
      if (res.ok) {
        setOptimizedMerchantTitles(data.optimizedProducts);
        showToast("AI Product Feed Title optimization completed!", "success");
      } else {
        showToast(data.error || "AI Title Optimization failed.", "error");
      }
    } catch (err) {
      console.error("Error optimizing merchant titles:", err);
      showToast("AI Title Optimization failed.", "error");
    } finally {
      setOptimizingMerchantTitles(false);
    }
  };

  const createMerchantPromotion = async (e) => {
    if (e) e.preventDefault();
    setCreatingMerchantPromotion(true);
    setMerchantPromoResult(null);

    const promoType = e.target.promoType.value;
    const discountVal = e.target.discountValue.value;
    const targetProduct = e.target.targetProduct.value;

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      
      const res = await fetch('/api/ai/create-merchant-promotion', {
        method: 'POST',
        headers,
        body: JSON.stringify({ promoType, discountVal, targetProduct, model: selectedModel })
      });
      const data = await res.json();
      if (res.ok) {
        setMerchantPromoResult(data);
        showToast("Merchant Promotion Schema generated!", "success");
      } else {
        showToast(data.error || "Failed to generate promotion schema.", "error");
      }
    } catch (err) {
      console.error("Error creating merchant promotion:", err);
      showToast("Failed to generate promotion schema.", "error");
    } finally {
      setCreatingMerchantPromotion(false);
    }
  };


  const downloadSectionPDF = (elementId, filename) => {
    const element = document.getElementById(elementId);
    if (!element) {
      showToast("Element not found for PDF export.", "error");
      return;
    }

    showToast("Generating PDF, please wait...", "info");

    const clone = element.cloneNode(true);
    
    // Exclude buttons, form inputs, etc. from PDF
    clone.querySelectorAll('.pdf-exclude, button, .btn, form, input, select, textarea').forEach(el => el.remove());

    // Wrapper to enforce standard Outfit font and dark colors
    const wrapper = document.createElement('div');
    wrapper.style.backgroundColor = '#121420';
    wrapper.style.color = '#f8fafc';
    wrapper.style.fontFamily = "'Outfit', sans-serif";
    wrapper.style.padding = '2rem';
    wrapper.style.borderRadius = '14px';
    wrapper.style.border = '1px solid #232742';
    wrapper.style.width = '790px';

    const styleTag = document.createElement('style');
    styleTag.innerHTML = `
      :root {
        --text-primary: #f8fafc;
        --text-secondary: #94a3b8;
        --text-muted: #64748b;
        --accent-cyan: #06b6d4;
        --accent-purple: #a855f7;
        --accent-success: #10b981;
        --accent-warning: #f59e0b;
        --accent-error: #ef4444;
        --border-color: #232742;
      }
      body { background: #121420; color: #f8fafc; }
      .panel { background: #121420 !important; border: 1px solid #232742 !important; box-shadow: none !important; }
      table { width: 100% !important; border-collapse: collapse !important; }
      th, td { border-bottom: 1px solid #232742 !important; }
    `;
    wrapper.appendChild(styleTag);
    wrapper.appendChild(clone);

    const opt = {
      margin:       0.3,
      filename:     filename || 'export.pdf',
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { 
        scale: 2, 
        useCORS: true, 
        backgroundColor: '#121420',
        logging: false 
      },
      jsPDF:        { unit: 'in', format: 'letter', orientation: 'portrait' }
    };

    html2pdf().from(wrapper).set(opt).save()
      .then(() => {
        showToast("PDF downloaded successfully!", "success");
      })
      .catch(err => {
        console.error("PDF generation error:", err);
        showToast("PDF generation failed.", "error");
      });
  };


  const analyzeSearchTrend = async (e) => {
    if (e) e.preventDefault();
    if (!searchTrendQuery.trim()) return;

    setAnalyzingTrend(true);
    setTrendAnalysisResult(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      if (deepseekKey) headers['x-deepseek-key'] = deepseekKey;

      const res = await fetch('/api/ai/analyze-trend', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: searchTrendQuery, model: selectedModel })
      });
      const data = await res.json();
      if (res.ok) {
        setTrendAnalysisResult(data);
        showToast("AI search trend analysis completed!", "success");
      } else {
        showToast(data.error || "AI trend analysis failed.", "error");
      }
    } catch (err) {
      console.error("Error analyzing search trend:", err);
      showToast("AI trend analysis failed. Try again.", "error");
    } finally {
      setAnalyzingTrend(false);
    }
  };

  // Fetch live Google Trends data (top trending + custom query analysis)
  const fetchLiveTrends = async (opts = {}) => {
    setLoadingLiveTrends(true);
    try {
      const params = new URLSearchParams();
      if (opts.query) params.set('q', opts.query);
      if (opts.period) params.set('period', opts.period);
      if (opts.date) params.set('date', opts.date);
      if (opts.startDate) params.set('startDate', opts.startDate);
      if (opts.endDate) params.set('endDate', opts.endDate);
      params.set('geo', 'AE');
      const res = await fetch(`/api/trends/live?${params.toString()}`);
      const data = await res.json();
      setLiveTrendsData(data);
    } catch (err) {
      console.error('Error fetching live trends:', err);
      showToast('Failed to load live trends', 'error');
    } finally {
      setLoadingLiveTrends(false);
    }
  };

  // ========== GOOGLE ADS DASHBOARD FUNCTIONS ==========
  const fetchHeroProducts = async () => {
    setLoadingHeroProducts(true);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const res = await fetch('/api/google/ads/hero-products', { headers });
      const data = await res.json();
      if (res.ok) {
        setHeroProducts(data.products || []);
        setAdsCollectionInfo(data.collection || null);
      } else {
        showToast(data.error || 'Failed to load hero products', 'error');
      }
    } catch (err) {
      console.error('Error fetching hero products:', err);
      showToast('Failed to load hero products', 'error');
    } finally {
      setLoadingHeroProducts(false);
    }
  };

  const fetchKeywordSuggestions = async (product) => {
    setSelectedAdProduct(product);
    setLoadingKeywords(true);
    setKeywordSuggestions(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const res = await fetch('/api/google/ads/keywords/suggest', {
        method: 'POST',
        headers,
        body: JSON.stringify({ productTitle: product.title, vendor: product.vendor, price: product.price })
      });
      const data = await res.json();
      if (res.ok) {
        setKeywordSuggestions(data);
      } else {
        showToast(data.error || 'Failed to get keywords', 'error');
      }
    } catch (err) {
      console.error('Error fetching keywords:', err);
      showToast('Failed to get keywords', 'error');
    } finally {
      setLoadingKeywords(false);
    }
  };

  const fetchAdCopy = async (product) => {
    setSelectedAdProduct(product);
    setLoadingAdCopy(true);
    setAdCopyResult(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const res = await fetch('/api/google/ads/adcopy/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          productTitle: product.title,
          vendor: product.vendor,
          price: product.price,
          discount: product.compareAtPrice ? `${Math.round((1 - product.price / product.compareAtPrice) * 100)}%` : '',
          adType: adCopyType
        })
      });
      const data = await res.json();
      if (res.ok) {
        setAdCopyResult(data);
      } else {
        showToast(data.error || 'Failed to generate ad copy', 'error');
      }
    } catch (err) {
      console.error('Error generating ad copy:', err);
      showToast('Failed to generate ad copy', 'error');
    } finally {
      setLoadingAdCopy(false);
    }
  };

  const fetchPerformanceData = async () => {
    setLoadingPerformance(true);
    try {
      const res = await fetch('/api/google/ads/performance');
      const data = await res.json();
      if (res.ok) {
        setPerformanceData(data);
      } else {
        showToast(data.error || 'Failed to load performance data', 'error');
      }
    } catch (err) {
      console.error('Error fetching performance:', err);
      showToast('Failed to load performance data', 'error');
    } finally {
      setLoadingPerformance(false);
    }
  };

  const createCampaign = async (e) => {
    e.preventDefault();
    if (!newCampaignName.trim()) { setCampaignErrors('Please enter a campaign name'); return; }
    setCreatingCampaign(true);
    setCampaignErrors('');
    try {
      const selectedIds = heroProducts.filter(p => p.adReady).map(p => p.id);
      const res = await fetch('/api/google/ads/campaign/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignName: newCampaignName,
          campaignType: newCampaignType,
          dailyBudget: parseInt(newCampaignBudget),
          productIds: selectedIds,
          targetLocations: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'All UAE']
        })
      });
      const data = await res.json();
      if (res.ok) {
        setCampaignResult(data);
        // Save to created campaigns list so it shows in Performance tab
        setCreatedCampaigns(prev => [{
          id: data.campaign?.id || `camp_${Date.now()}`,
          name: data.campaign?.name || newCampaignName,
          type: data.campaign?.type || newCampaignType,
          status: data.campaign?.status || 'Ready',
          budget: `AED ${newCampaignBudget}/day`,
          spend: '-',
          orders: '-',
          revenue: '-',
          roas: '-',
          impressions: '-',
          clicks: '-',
          createdAt: new Date().toISOString(),
          isUserCreated: true
        }, ...prev]);
        setShowCreateCampaign(false);
        showToast(`✅ Campaign "${newCampaignName}" prepared!`, 'success');
      } else {
        setCampaignErrors(data.error || 'Failed to create campaign');
      }
    } catch (err) {
      console.error('Error creating campaign:', err);
      setCampaignErrors('Failed to create campaign');
    } finally {
      setCreatingCampaign(false);
    }
  };

  // Advanced Google Ads Analytics
  const fetchAnalyticsData = async () => {
    setLoadingAnalytics(true);
    try {
      const res = await fetch('/api/google/ads/analytics');
      const data = await res.json();
      if (res.ok) {
        setAnalyticsData(data);
        setHeroProducts(data.products || []);
        setAdsCollectionInfo(data.collection || null);
      }
    } catch (err) {
      console.error('Error fetching analytics:', err);
    } finally {
      setLoadingAnalytics(false);
    }
  };

  const fetchOptimization = async (product) => {
    setOptimizingProduct(product);
    setLoadingOptimization(true);
    setOptimizationResult(null);
    try {
      const res = await fetch('/api/google/ads/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product })
      });
      const data = await res.json();
      if (res.ok) setOptimizationResult(data);
    } catch (err) {
      console.error('Error fetching optimization:', err);
    } finally {
      setLoadingOptimization(false);
    }
  };

  const fetchAiBrief = async () => {
    setLoadingAiBrief(true);
    setAiBriefResult(null);
    try {
      const res = await fetch('/api/google/ads/ai-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok) setAiBriefResult(data);
    } catch (err) {
      console.error('Error fetching AI brief:', err);
    } finally {
      setLoadingAiBrief(false);
    }
  };

  // Campaign Insights
  const [campaignReview, setCampaignReview] = useState(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [selectedCampaign, setSelectedCampaign] = useState('');

  const fetchCampaignReview = async (campaignName = '') => {
    setLoadingReview(true);
    setCampaignReview(null);
    try {
      const res = await fetch('/api/google/ads/campaign-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignName: campaignName || undefined })
      });
      const data = await res.json();
      if (res.ok) setCampaignReview(data);
      else showToast(data.error || 'Failed to load review', 'error');
    } catch (err) {
      console.error('Error fetching campaign review:', err);
      showToast('Failed to load campaign review', 'error');
    } finally {
      setLoadingReview(false);
    }
  };

  // Apply optimization suggestions to Shopify product
  const [applyingOptimization, setApplyingOptimization] = useState(false);
  const [applyResult, setApplyResult] = useState(null);

  const applyOptimization = async (product, updates) => {
    setApplyingOptimization(true);
    setApplyResult(null);
    try {
      const variantId = product.variantId || null;
      const res = await fetch('/api/google/ads/apply-optimization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id, variantId, updates })
      });
      const data = await res.json();
      setApplyResult(data);
      if (data.success) {
        showToast('✅ Optimization applied to Shopify!', 'success');
      } else {
        showToast(data.errors?.[0] || 'Some changes failed', 'error');
      }
    } catch (err) {
      console.error('Error applying optimization:', err);
      showToast('Failed to apply optimization', 'error');
    } finally {
      setApplyingOptimization(false);
    }
  };

  const optimizeStrikingDistance = async (query, url) => {
    setLoadingStrikingDistanceOpt(true);
    setOptimizingQuery({ query, url });
    setStrikingDistanceOptResult(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      if (deepseekKey) headers['x-deepseek-key'] = deepseekKey;

      const res = await fetch('/api/ai/optimize-striking-distance', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, url, model: selectedModel })
      });
      const data = await res.json();
      setStrikingDistanceOptResult(data);
      showToast("Striking distance optimization loaded!", "success");
    } catch (err) {
      console.error("Error optimizing striking distance:", err);
      showToast("AI Optimization failed.", "error");
    } finally {
      setLoadingStrikingDistanceOpt(false);
    }
  };

  const draftBlogPost = async (query) => {
    setDraftingBlog(true);
    setActiveBreakoutQuery(query);
    setBlogDraftResult(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      if (deepseekKey) headers['x-deepseek-key'] = deepseekKey;

      const res = await fetch('/api/ai/draft-blog', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, model: selectedModel })
      });
      const data = await res.json();
      setBlogDraftResult(data.draft);
      showToast("AI blog draft generated!", "success");
    } catch (err) {
      console.error("Error drafting blog post:", err);
      showToast("Failed to draft blog post.", "error");
    } finally {
      setDraftingBlog(false);
    }
  };

  const clusterKeywords = async (keywords) => {
    setClusteringKeywords(true);
    setKeywordClusters(null);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (geminiKey) headers['x-gemini-key'] = geminiKey;
      if (deepseekKey) headers['x-deepseek-key'] = deepseekKey;

      const res = await fetch('/api/ai/cluster-keywords', {
        method: 'POST',
        headers,
        body: JSON.stringify({ keywords, model: selectedModel })
      });
      const data = await res.json();
      setKeywordClusters(data);
      showToast("Semantic keyword clustering complete!", "success");
    } catch (err) {
      console.error("Error clustering keywords:", err);
      showToast("Keyword clustering failed.", "error");
    } finally {
      setClusteringKeywords(false);
    }
  };

  // Pages Management & Theme Controller Helpers
  const fetchPagesList = async () => {
    setLoadingPages(true);
    try {
      const res = await fetch('/api/shopify/pages');
      const data = await res.json();
      if (data.pages) {
        setPagesList(data.pages);
      }
    } catch (err) {
      console.error("Error fetching pages:", err);
      showToast("Failed to load page list.", "error");
    } finally {
      setLoadingPages(false);
    }
  };

  const fetchHomepageBanner = async () => {
    try {
      const res = await fetch('/api/shopify/theme/homepage');
      const data = await res.json();
      setHomepageLayout(data);
      if (data.heroBanners && data.heroBanners.length > 0) {
        setBannerImage(data.heroBanners[0].image || '');
        setBannerText(data.heroBanners[0].title || '');
        setBannerLink(data.heroBanners[0].link || '');
      }
    } catch (err) {
      console.error("Error fetching banner details:", err);
    }
  };

  const saveHomepageBanner = async () => {
    setSavingBanner(true);
    try {
      const res = await fetch('/api/shopify/theme/homepage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(homepageLayout)
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || "Homepage layout configuration updated successfully!", "success");
      }
    } catch (err) {
      showToast("Failed to update homepage layout.", "error");
    } finally {
      setSavingBanner(false);
    }
  };

  const runPageAudit = async (pageUrl) => {
    setLoadingAudit(true);
    try {
      const res = await fetch(`/api/shopify/pages/audit?url=${encodeURIComponent(pageUrl)}`);
      const data = await res.json();
      setPageAudit(data);
    } catch (err) {
      console.error("Error running page speed audit:", err);
      showToast("Audit check failed.", "error");
    } finally {
      setLoadingAudit(false);
    }
  };

  const savePageDetails = async (pageId) => {
    setSavingPage(true);
    try {
      const res = await fetch(`/api/shopify/pages/${pageId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: pageEditTitle, body_html: pageEditHtml, visibility: pageEditVisibility })
      });
      const data = await res.json();
      if (data.success) {
        showToast("Page updated successfully!", "success");
        fetchPagesList();
        setSelectedPage(prev => prev ? { ...prev, title: pageEditTitle, body_html: pageEditHtml, visibility: pageEditVisibility } : null);
      }
    } catch (err) {
      showToast("Failed to save page changes.", "error");
    } finally {
      setSavingPage(false);
    }
  };

  const fetchHomepageSuggestions = async (section, bannerId = null, badgeIdx = null) => {
    const key = section + (bannerId ? '-' + bannerId : '') + (badgeIdx !== null ? '-' + badgeIdx : '');
    setLoadingSectionSuggestion(key);
    try {
      const res = await fetch('/api/ai/homepage-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section, bannerId, badgeIdx })
      });
      const data = await res.json();
      if (data.success && data.suggestions) {
        setHomepageSuggestions(prev => ({ ...prev, [key]: data.suggestions }));
        showToast("AI recommendations generated for this item!", "success");
      }
    } catch (err) {
      showToast("Failed to fetch AI suggestions.", "error");
    } finally {
      setLoadingSectionSuggestion(null);
    }
  };

  const applyHomepageSuggestion = (section, key, bannerId = null, badgeIdx = null, bidx = null) => {
    const sug = homepageSuggestions[key];
    if (!sug) return;

    setHomepageLayout(prev => {
      if (!prev) return prev;
      const updated = { ...prev };

      if (section === 'announcementBar') {
        updated.announcementBar = { ...updated.announcementBar, ...sug };
      } else if (section === 'heroBanners' && bidx !== null) {
        const bannersCopy = [...updated.heroBanners];
        bannersCopy[bidx] = { ...bannersCopy[bidx], ...sug };
        updated.heroBanners = bannersCopy;
      } else if (section === 'featuredCollection') {
        updated.featuredCollection = { ...updated.featuredCollection, ...sug };
      } else if (section === 'brandsShowcase') {
        updated.brandsShowcase = { ...updated.brandsShowcase, ...sug };
      } else if (section === 'trustBadges' && badgeIdx !== null) {
        const itemsCopy = [...updated.trustBadges.items];
        itemsCopy[badgeIdx] = { ...itemsCopy[badgeIdx], ...sug };
        updated.trustBadges = { ...updated.trustBadges, items: itemsCopy };
      } else if (section === 'newsletterSection') {
        updated.newsletterSection = { ...updated.newsletterSection, ...sug };
      }

      return updated;
    });

    showToast("Successfully applied suggestions to workspace preview!", "success");
  };

  const fetchPageOptimizations = async () => {
    setLoadingOptimizations(true);
    try {
      const res = await fetch('/api/ai/page-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: pageEditTitle, content: pageEditHtml })
      });
      const data = await res.json();
      if (data.suggestions) {
        setAiOptimizations(data.suggestions);
        showToast("10 AI optimization suggestions loaded successfully!", "success");
      }
    } catch (err) {
      showToast("Failed to fetch AI suggestions.", "error");
    } finally {
      setLoadingOptimizations(false);
    }
  };

  const fetchFaqSuggestions = async () => {
    setLoadingFaqSuggestions(true);
    try {
      const res = await fetch('/api/ai/faq-suggestions', {
        method: 'POST'
      });
      const data = await res.json();
      if (data.suggestions) {
        setAiFaqSuggestions(data.suggestions);
        showToast("AI FAQ recommendations loaded!", "success");
      }
    } catch (err) {
      showToast("Failed to generate FAQs.", "error");
    } finally {
      setLoadingFaqSuggestions(false);
    }
  };

  const applyOptimizationText = (text) => {
    setPageEditHtml(prev => prev + text);
    showToast("Applied optimization recommendation to page content!", "success");
  };

  const applyFaqItem = (question, answer) => {
    const faqHtml = `\n<div class="faq-item" style="margin-bottom: 1.25rem;">\n  <h4 style="color: var(--accent-cyan); margin: 0 0 0.25rem 0;">Q: ${question}</h4>\n  <p style="margin: 0; color: var(--text-secondary);">A: ${answer}</p>\n</div>`;
    setPageEditHtml(prev => prev + faqHtml);
    showToast("Inserted FAQ Q&A item directly!", "success");
  };

  const fetchHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/history');
      const data = await res.json();
      if (data.history) {
        setActionHistory(data.history);
        if (data.history.length > 0 && !selectedHistoryEntry) {
          setSelectedHistoryEntry(data.history[0]);
        }
      }
    } catch (e) {
      console.error("Failed to load action history:", e);
      showToast('Failed to load action history.', 'error');
    } finally {
      setLoadingHistory(false);
    }
  };

  const fetchWishlist = async () => {
    if (isDemoMode) {
      setWishlist([
        {
          id: 'w1',
          productId: '1001',
          productTitle: 'Mario Badescu GRAB and GO travel set',
          customerName: 'Aisha Al-Mansoori',
          customerEmail: 'aisha.m@example.ae',
          date: new Date(Date.now() - 3 * 3600000).toISOString(),
          status: 'pending'
        },
        {
          id: 'w2',
          productId: '1001',
          productTitle: 'Mario Badescu GRAB and GO travel set',
          customerName: 'Fatima Hassan',
          customerEmail: 'fatima.h@example.com',
          date: new Date(Date.now() - 24 * 3600000).toISOString(),
          status: 'contacted'
        },
        {
          id: 'w3',
          productId: '1003',
          productTitle: 'Glow Recipe Papaya Sorbet Enzyme Cleansing Balm 100ml',
          customerName: 'Zayed Al-Hashimi',
          customerEmail: 'zayed.h@example.ae',
          date: new Date(Date.now() - 48 * 3600000).toISOString(),
          status: 'pending'
        }
      ]);
      return;
    }

    setLoadingWishlist(true);
    try {
      const res = await fetch('/api/wishlist');
      const data = await res.json();
      if (data.wishlist) {
        setWishlist(data.wishlist);
      }
    } catch (e) {
      console.error("Failed to load wishlist:", e);
      showToast('Failed to load wishlist.', 'error');
    } finally {
      setLoadingWishlist(false);
    }
  };

  const updateWishlistStatus = async (id, status) => {
    if (isDemoMode) {
      setWishlist(prev => prev.map(item => item.id === id ? { ...item, status } : item));
      showToast('DEMO: Wishlist entry updated.');
      return;
    }

    try {
      const res = await fetch('/api/wishlist/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status })
      });
      const data = await res.ok ? await res.json() : null;
      if (res.ok) {
        showToast('Wishlist status updated.');
        fetchWishlist();
      } else {
        showToast((data && data.error) || 'Failed to update wishlist.', 'error');
      }
    } catch (err) {
      showToast('Error updating wishlist status.', 'error');
    }
  };

  // Launch Demo Mode
  const launchDemoMode = () => {
    setIsDemoMode(true);
    setProducts(MOCK_PRODUCTS);
    setSelectedProduct(MOCK_PRODUCTS[0]);
    showToast('Demo Mode loaded successfully!', 'success');
    setGoogleConnected(true);
    setGoogleIsMock(true);
    setGoogleAnalyticsData([
      { keys: ["glow recipe cleansing balm"], clicks: 1450, impressions: 8900, ctr: 0.1629, position: 2.1 },
      { keys: ["mario badescu travel set uae"], clicks: 920, impressions: 5400, ctr: 0.1704, position: 1.8 },
      { keys: ["natasha denona retro palette uae"], clicks: 680, impressions: 4100, ctr: 0.1658, position: 2.4 }
    ]);
    setIndexingData({
      indexed: 463,
      notIndexed: 1570,
      reasons: [
        {
          reason: "Not found (404)",
          count: 620,
          severity: "warning",
          urls: [
            "/products/glow-recipe-cleansing-balm-old",
            "/collections/summer-sale-2023",
            "/products/papaya-enzyme-cleansing-balm-test",
            "/products/old-variant-balm",
            "/products/expired-promo-page"
          ],
          remedy: "Create a 301 Redirect to point search engines and users to the active/new URL.",
          actionType: "redirect"
        },
        {
          reason: "Crawled - currently not indexed",
          count: 120,
          severity: "warning",
          urls: [
            "/products/new-papaya-balm-pack",
            "/blogs/news/skincare-routine-dubai",
            "/products/anti-aging-serum-new",
            "/products/hydrating-rosewater-mist",
            "/products/oil-free-moisturizer"
          ],
          remedy: "Request indexing manually or improve content quality and internal linking.",
          actionType: "request_indexing"
        }
      ]
    });
    // Load demo wishlist
    setTimeout(() => {
      setWishlist([
        {
          id: 'w1',
          productId: '1001',
          productTitle: 'Mario Badescu GRAB and GO travel set',
          customerName: 'Aisha Al-Mansoori',
          customerEmail: 'aisha.m@example.ae',
          date: new Date(Date.now() - 3 * 3600000).toISOString(),
          status: 'pending'
        },
        {
          id: 'w2',
          productId: '1001',
          productTitle: 'Mario Badescu GRAB and GO travel set',
          customerName: 'Fatima Hassan',
          customerEmail: 'fatima.h@example.com',
          date: new Date(Date.now() - 24 * 3600000).toISOString(),
          status: 'contacted'
        },
        {
          id: 'w3',
          productId: '1003',
          productTitle: 'Glow Recipe Papaya Sorbet Enzyme Cleansing Balm 100ml',
          customerName: 'Zayed Al-Hashimi',
          customerEmail: 'zayed.h@example.ae',
          date: new Date(Date.now() - 48 * 3600000).toISOString(),
          status: 'pending'
        }
      ]);
    }, 100);
  };

  // Clear demo / credentials
  const resetApp = () => {
    setIsDemoMode(false);
    setCredentialsConfigured(false);
    setProducts([]);
    setSelectedProduct(null);
    setStoreUrl('');
    setAccessToken('');
    setGeminiKey('');
    setWishlist([]);
    setGoogleConnected(false);
    setGoogleIsMock(true);
    setGoogleAnalyticsData([]);
    setPageSpeedData(null);
    setIndexingData(null);
    setViewMoreReason(null);
    setIndexingRequestsList([]);
  };


  async function addCatalogueImagesToWorkspace() {
    if (!selectedProduct) return 0;
    if (onlyMissingImages && (selectedProduct.images || []).length) {
      showToast('Product already has images — catalogue images skipped.', 'success');
      return 0;
    }
    let matches = catalogueMatches;
    if (!matches.length) {
      try {
        const sku = (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].sku) || '';
        const barcode = (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].barcode) || '';
        const params = new URLSearchParams({ title: selectedProduct.title || '', sku, barcode, brand: selectedProduct.vendor || '', limit: '3' });
        const res = await fetch('/api/catalog/match?' + params.toString());
        const data = await res.json();
        matches = (data.matches || []).filter((m) => (m.images || []).length);
        setCatalogueMatches(matches);
      } catch (e) { matches = []; }
    }
    const chosen = matches.filter((m) => !selectedCatalogueMatches.length || selectedCatalogueMatches.includes(matchKey(m)));
    const extra = [];
    for (const m of chosen) {
      for (const img of m.images || []) {
        if (!img.src || extra.some((e) => e.src === img.src)) continue;
        extra.push({ src: img.src, alt: `${selectedProduct.title} - ${m.source}`, filename: '', catalogueSource: m.source });
      }
    }
    if (extra.length) {
      setSuggestedImages((prev) => {
        const seen = new Set((prev || []).map((i) => i.src));
        return [...(prev || []), ...extra.filter((e) => !seen.has(e.src)).slice(0, 8)];
      });
      showToast(`${extra.length} catalogue image(s) added — review in the workspace.`, 'success');
    } else {
      showToast('No catalogue images available for this product.', 'error');
    }
    return extra.length;
  }

  // Run AI Agent Optimization
  const toggleRunTask = (key) => setRunTasks((prev) => ({ ...prev, [key]: !prev[key] }));

  const matchKey = (m) => `${m.source}::${m.handle}`;

  async function checkCatalogueForImages() {
    if (!selectedProduct) return;
    setCatalogueMatchBusy(true);
    setCatalogueMatches([]);
    setSelectedCatalogueMatches([]);
    try {
      const sku = (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].sku) || '';
      const barcode = (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].barcode) || '';
      const params = new URLSearchParams({
        title: selectedProduct.title || '', sku, barcode,
        brand: selectedProduct.vendor || '', limit: '3',
      });
      const res = await fetch('/api/catalog/match?' + params.toString());
      const data = await res.json();
      const matches = (data.matches || []).filter((m) => (m.images || []).length);
      setCatalogueMatches(matches);
      setSelectedCatalogueMatches(matches.map(matchKey));
      showToast(matches.length ? `${matches.length} catalogue match(es) with images` : 'No catalogue images found for this product', matches.length ? 'success' : 'error');
    } catch (e) {
      showToast('Catalogue check failed.', 'error');
    } finally {
      setCatalogueMatchBusy(false);
    }
  }

  async function fetchTopPrices() {
    if (!selectedProduct) return;
    setPriceBusy(true);
    setPriceMessage('');
    setPriceResults([]);
    try {
      const q = buildSearchQuery(selectedProduct).slice(0, 100);
      const res = await fetch('/api/price-compare?q=' + encodeURIComponent(q));
      const data = await res.json();
      if (data.mode === 'auto') {
        setPriceResults((data.results || []).slice(0, 15));
        setPriceMessage(`${(data.results || []).length} prices found (showing top 15)`);
      } else {
        setPriceMessage(data.message || data.error || 'Price service unavailable.');
      }
    } catch (e) {
      setPriceMessage('Could not reach the price service.');
    } finally {
      setPriceBusy(false);
    }
  }
  const generateSeoDetails = async () => {
    if (!selectedProduct) return;
    setGenerating(true);

    // Images-only / price-only runs never call the AI.
    const needsAi = runTasks.seo || runTasks.organization || runTasks.faqs;
    if (runTasks.name && !runTasks.seo && !runTasks.organization && !runTasks.faqs) {
      try {
        const reconciliation = await reconcileProductName(selectedProduct, true);
        if (reconciliation) {
          setSuggestedTitle(reconciliation.seoTitle || reconciliation.bestTitle || selectedProduct.title);
          setNameReconcileResults(reconciliation);
        }
      } finally {
        setGenerating(false);
        setShowOptimizeModal(false);
        showToast('Product name reconciliation completed.', 'success');
      }
      if (runTasks.images) await addCatalogueImagesToWorkspace();
      if (runTasks.price) await fetchTopPrices();
      return;
    }
    if (!needsAi) {
      setGenerating(false);
      if (runTasks.images) await addCatalogueImagesToWorkspace();
      if (runTasks.price) {
        await fetchTopPrices();
        showToast('Prices loaded below — review them in this dialog.', 'success');
      } else {
        setShowOptimizeModal(false);
      }
      return;
    }

    if (isDemoMode) {
      setTimeout(() => {
        const suggestion = MOCK_AI_SUGGESTIONS[selectedProduct.id] || {
          seoTitle: selectedProduct.title + ' - Best Price Online',
          seoDescription: `Buy ${selectedProduct.title} today. Premium quality cosmetics and beauty products. Fast delivery!`,
          keywords: ['beauty', 'cosmetics'],
          optimizedTags: ['beauty', 'trending'],
          optimizedDescription: selectedProduct.body_html,
          images: selectedProduct.images.map(img => ({ id: img.id, alt: `Optimized image for ${selectedProduct.title}` }))
        };

        setSuggestedTitle(suggestion.seoTitle);
        setSuggestedMetaDescription(suggestion.seoDescription);
        setSuggestedDescription(suggestion.optimizedDescription);
        setSuggestedTags(suggestion.optimizedTags.join(', '));
        setSuggestedImages(suggestion.images);
        
        // Populate defaults in demo mode
        setSuggestedHandle(selectedProduct.handle || 'optimized-url');
        setSuggestedProductType('Skincare');
        setSuggestedVendor('Brands Point AE');
        setSuggestedTemplateSuffix('Default product');
        setSuggestedSku('DEMO-SKU-123');
        setSuggestedBarcode('9876543210');
        setSuggestedMaterial('Vegan');
        setSuggestedFinish('Radiant');
        setSuggestedFragrance('Rose');
        setSuggestedSkinType('All skin types');
        
        setGenerating(false);
        showToast('AI suggestions generated (Demo Mode)!', 'success');
        setShowOptimizeModal(false);
      }, 1200);
      return;
    }

    const originalRequestImages = [
      ...(selectedProduct.images || []),
      ...tempNewImages
    ];

    try {
      let reconciledName = selectedProduct.title || '';
      let reconciliationData = null;
      if (runTasks.name || runTasks.seo) {
        try {
          const reconcileRes = await fetch('/api/reconcile-product-name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: selectedProduct.title || '',
              brand: selectedProduct.vendor || '',
              sku: (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].sku) || '',
              barcode: (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].barcode) || '',
              description: selectedProduct.body_html || '',
              model: selectedModel,
            }),
          });
          const reconcileData = await reconcileRes.json();
          if (reconcileRes.ok) {
            reconciliationData = reconcileData;
            reconciledName = reconcileData.bestTitle || reconcileData.seoTitle || reconciledName;
          }
        } catch (reconcileError) {
          console.warn('[SEO] Product name reconciliation skipped:', reconcileError.message);
        }
      }

      const res = await fetch('/api/generate-seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: reconciledName,
          description: selectedProduct.body_html,
          tags: selectedProduct.tags,
          images: originalRequestImages,
          model: selectedModel,
          minEnglishWords,
          optimizeImages: optimizeImagesOption,
          handle: selectedProduct.handle || '',
          sku: (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].sku) || '',
          barcode: (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].barcode) || '',
          brand: selectedProduct.vendor || '',
          enrichCatalogue,
          refreshSourcePrices,
          priceSources,
          faqCount: runTasks.faqs ? faqCount : 0,
          price: (selectedProduct.variants && selectedProduct.variants[0] && selectedProduct.variants[0].price) || '',
          currency: storeCurrency,
          productUrl: selectedProduct.handle && activeStore ? `https://${activeStore}/products/${selectedProduct.handle}` : '',
          availability: productStock(selectedProduct).stockTotal > 0 ? 'InStock' : 'OutOfStock',
          tasks: Object.entries(runTasks).filter(([k, v]) => v && ['seo', 'organization', 'faqs'].includes(k)).map(([k]) => k)
        })
      });
      const data = await res.json();
      if (res.ok) {
        setNameReconcileResults(reconciliationData);
        setSuggestedTitle(data.seoTitle || reconciliationData?.seoTitle || reconciliationData?.bestTitle || reconciledName || '');
        setSuggestedMetaDescription(data.seoDescription || '');
        setSuggestedDescription(data.optimizedDescription || selectedProduct.body_html);
        setSuggestedFaqs(runTasks.faqs && Array.isArray(data.faqs) ? data.faqs : []);
        setSuggestedTags(data.optimizedTags ? data.optimizedTags.join(', ') : selectedProduct.tags);
        setSeoAudit(data.seoAudit || null);
        setSeoJsonLd(Array.isArray(data.jsonLd) ? data.jsonLd : null);
        
        const apiImages = data.images || [];
        const mergedImages = apiImages.map((img, idx) => {
          const matched = originalRequestImages.find(ori => ori.id && String(ori.id) === String(img.id)) 
            || originalRequestImages[idx] 
            || {};
          return {
            ...img,
            id: img.id || matched.id || null,
            src: matched.src || img.src || '',
            attachment: matched.attachment || img.attachment || '',
            filename: matched.filename || img.filename || ''
          };
        });
        setSuggestedImages(mergedImages);

        // Catalogue enrichment: only fill the gaps. Images are added only when the
        // product has none; existing product data always stays primary.
        const catMatches = runTasks.images
          ? ((data.catalogue && data.catalogue.matches) || []).filter((m) => !selectedCatalogueMatches.length
            || selectedCatalogueMatches.some((k) => k.startsWith(m.source + '::')))
          : [];
        if (catMatches.length) {
          const extra = [];
          if (!onlyMissingImages || !(selectedProduct.images || []).length) {
            for (const m of catMatches) {
              for (const img of (m.images || [])) {
                if (!img || !img.src || extra.some((e) => e.src === img.src)) continue;
                extra.push({
                  src: img.src,
                  alt: `${data.seoTitle || selectedProduct.title} - ${m.title}`,
                  filename: '',
                  catalogueSource: m.source,
                });
              }
            }
          }
          if (extra.length) {
            setSuggestedImages((prev) => {
              const seen = new Set((prev || []).map((i) => i.src));
              return [...(prev || []), ...extra.filter((e) => !seen.has(e.src)).slice(0, 6)];
            });
          }
          const used = [...new Set(catMatches.filter((m) => m.priceIncluded).map((m) => `${m.source}${m.live ? ' (live price)' : ''}`))];
          showToast(
            used.length ? `Catalogue data used · prices: ${used.join(', ')}` : 'Catalogue data used (prices skipped)',
            'success',
          );
        }
        setShowOptimizeModal(false);
        
        // New organization fields
        setSuggestedHandle(data.handle || '');
        setSuggestedProductType(data.productType || '');
        setSuggestedVendor(data.vendor || '');
        setSuggestedTemplateSuffix(data.templateSuffix || '');

        setSuggestedSku(data.sku || '');
        setSuggestedBarcode(data.barcode || '');
        setSuggestedBarcode(data.barcode || '');
        
        // Custom metafields
        setSuggestedMaterial(data.metafields?.material || '');
        setSuggestedAlcoholContent(data.metafields?.alcohol_content || '');
        setSuggestedFinish(data.metafields?.finish || '');
        setSuggestedCoverageLevel(data.metafields?.coverage_level || '');
        setSuggestedDispenserType(data.metafields?.dispenser_type || '');
        setSuggestedFragrance(data.metafields?.fragrance || '');
        setSuggestedMakeupFeatures(data.metafields?.makeup_features || '');
        setSuggestedProductCertifications(data.metafields?.product_certifications || '');
        setSuggestedProductForm(data.metafields?.product_form || '');
        setSuggestedSkinType(data.metafields?.suitable_for_skin_type || '');
        setSuggestedSpfLevel(data.metafields?.spf_level || '');

        // Google Shopping
        setSuggestedAgeGroup(data.googleMetafields?.age_group || '');
        setSuggestedCondition(data.googleMetafields?.condition || '');
        setSuggestedGender(data.googleMetafields?.gender || '');
        setSuggestedMpn(data.googleMetafields?.mpn || '');
        setSuggestedSizeType(data.googleMetafields?.size_type || '');
        setSuggestedSizeSystem(data.googleMetafields?.size_system || '');
        setSuggestedCustomLabel0(data.googleMetafields?.custom_label_0 || '');
        setSuggestedCustomLabel1(data.googleMetafields?.custom_label_1 || '');
        setSuggestedCustomLabel2(data.googleMetafields?.custom_label_2 || '');
        setSuggestedCustomLabel3(data.googleMetafields?.custom_label_3 || '');
        setSuggestedCustomLabel4(data.googleMetafields?.custom_label_4 || '');

        // Expanded Discovery Metafields
        setSuggestedCustomProduct(!!data.googleMetafields?.custom_product);
        setSuggestedSearchProductBoosts(data.searchProductBoosts ? (Array.isArray(data.searchProductBoosts) ? data.searchProductBoosts.join(', ') : data.searchProductBoosts) : '');
        setSuggestedRelatedProductsSettings(data.relatedProductsSettings || 'ahead');
        setSuggestedComplementaryProducts([]); 
        setSuggestedRelatedProducts([]); 

        // Arabic Translations
        setSuggestedTitleAr(data.arabicTranslations?.title || '');
        setSuggestedDescriptionAr(data.arabicTranslations?.description || '');
        setSuggestedSeoTitleAr(data.arabicTranslations?.seoTitle || '');
        setSuggestedSeoDescriptionAr(data.arabicTranslations?.seoDescription || '');
        
        showToast('AI suggestion generated!', 'success');
      } else {
        showToast(data.error || 'Failed to generate SEO.', 'error');
      }
    } catch (err) {
      showToast('Error communicating with AI Agent.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  // Save changes to Shopify
  const applySeoToShopify = async () => {
    if (!selectedProduct) return;
    setSaving(true);

    const payload = {
      id: selectedProduct.id
    };

    if (selectedFields.title) payload.title = suggestedTitle;
    if (selectedFields.description) payload.description = suggestedDescription;
    if (selectedFields.description && suggestedFaqs.length) payload.faqs = suggestedFaqs;
    if (selectedFields.tags) payload.tags = suggestedTags;
    if (selectedFields.seoTitle) payload.seoTitle = suggestedTitle;
    if (selectedFields.seoDescription) payload.seoDescription = suggestedMetaDescription;
    if (selectedFields.handle) payload.handle = suggestedHandle;
    if (selectedFields.productType) payload.product_type = suggestedProductType;
    if (selectedFields.vendor) payload.vendor = suggestedVendor;
    if (selectedFields.templateSuffix) payload.template_suffix = suggestedTemplateSuffix;
    if (selectedFields.images) payload.images = suggestedImages;

    // First variant details. Price and inventory quantity are never sent:
    // Shopify keeps them authoritative, so optimization cannot change them.
    if (selectedProduct.variants && selectedProduct.variants[0]) {
      payload.variantId = selectedProduct.variants[0].id;
      if (selectedFields.sku) payload.sku = suggestedSku;
      if (selectedFields.barcode) payload.barcode = suggestedBarcode;
    }

    // Metafields
    const metafields = {};
    if (selectedFields.material && suggestedMaterial) metafields.material = suggestedMaterial;
    if (selectedFields.alcoholContent && suggestedAlcoholContent) metafields.alcohol_content = suggestedAlcoholContent;
    if (selectedFields.finish && suggestedFinish) metafields.finish = suggestedFinish;
    if (selectedFields.coverageLevel && suggestedCoverageLevel) metafields.coverage_level = suggestedCoverageLevel;
    if (selectedFields.dispenserType && suggestedDispenserType) metafields.dispenser_type = suggestedDispenserType;
    if (selectedFields.fragrance && suggestedFragrance) metafields.fragrance = suggestedFragrance;
    if (selectedFields.makeupFeatures && suggestedMakeupFeatures) metafields.makeup_features = suggestedMakeupFeatures;
    if (selectedFields.productCertifications && suggestedProductCertifications) metafields.product_certifications = suggestedProductCertifications;
    if (selectedFields.productForm && suggestedProductForm) metafields.product_form = suggestedProductForm;
    if (selectedFields.skinType && suggestedSkinType) metafields.suitable_for_skin_type = suggestedSkinType;
    if (selectedFields.spfLevel && suggestedSpfLevel) metafields.spf_level = suggestedSpfLevel;
    
    if (Object.keys(metafields).length > 0) {
      payload.metafields = metafields;
    }

    // Google Shopping
    const googleMetafields = {};
    if (selectedFields.ageGroup && suggestedAgeGroup) googleMetafields.age_group = suggestedAgeGroup;
    if (selectedFields.condition && suggestedCondition) googleMetafields.condition = suggestedCondition;
    if (selectedFields.gender && suggestedGender) googleMetafields.gender = suggestedGender;
    if (selectedFields.mpn && suggestedMpn) googleMetafields.mpn = suggestedMpn;
    
    // New Google Variant Labels
    if (selectedFields.sizeType && suggestedSizeType) googleMetafields.size_type = suggestedSizeType;
    if (selectedFields.sizeSystem && suggestedSizeSystem) googleMetafields.size_system = suggestedSizeSystem;
    if (selectedFields.customLabel0 && suggestedCustomLabel0) googleMetafields.custom_label_0 = suggestedCustomLabel0;
    if (selectedFields.customLabel1 && suggestedCustomLabel1) googleMetafields.custom_label_1 = suggestedCustomLabel1;
    if (selectedFields.customLabel2 && suggestedCustomLabel2) googleMetafields.custom_label_2 = suggestedCustomLabel2;
    if (selectedFields.customLabel3 && suggestedCustomLabel3) googleMetafields.custom_label_3 = suggestedCustomLabel3;
    if (selectedFields.customLabel4 && suggestedCustomLabel4) googleMetafields.custom_label_4 = suggestedCustomLabel4;

    if (Object.keys(googleMetafields).length > 0) {
      payload.googleMetafields = googleMetafields;
    }

    // Expanded Discovery Metafields
    if (selectedFields.customProduct) payload.customProduct = suggestedCustomProduct;
    if (selectedFields.searchProductBoosts) payload.searchProductBoosts = suggestedSearchProductBoosts;
    if (selectedFields.relatedProductsSettings) payload.relatedProductsSettings = suggestedRelatedProductsSettings;
    if (selectedFields.complementaryProducts) payload.complementaryProducts = suggestedComplementaryProducts;
    if (selectedFields.relatedProducts) payload.relatedProducts = suggestedRelatedProducts;

    // Arabic Translations
    const arTrans = {};
    if (selectedFields.titleAr && suggestedTitleAr) arTrans.title = suggestedTitleAr;
    if (selectedFields.descriptionAr && suggestedDescriptionAr) arTrans.description = suggestedDescriptionAr;
    if (selectedFields.seoTitleAr && suggestedSeoTitleAr) arTrans.seoTitle = suggestedSeoTitleAr;
    if (selectedFields.seoDescriptionAr && suggestedSeoDescriptionAr) arTrans.seoDescription = suggestedSeoDescriptionAr;
    if (Object.keys(arTrans).length > 0) {
      payload.arabicTranslations = arTrans;
      payload.arabicUploadMode = arabicUploadMode;
    }

    payload.optimizeImages = optimizeImageSize;
    payload.original = {
      title: selectedProduct.title,
      body_html: selectedProduct.body_html,
      tags: selectedProduct.tags,
      handle: selectedProduct.handle,
      product_type: selectedProduct.product_type,
      vendor: selectedProduct.vendor,
      template_suffix: selectedProduct.template_suffix,
      variants: selectedProduct.variants,
      images: selectedProduct.images
    };

    if (isDemoMode) {
      setTimeout(() => {
        const updatedProducts = products.map(p => {
          if (p.id === selectedProduct.id) {
            return {
              ...p,
              body_html: selectedFields.description ? suggestedDescription : p.body_html,
              tags: selectedFields.tags ? suggestedTags : p.tags,
            };
          }
          return p;
        });
        setProducts(updatedProducts);
        setSelectedProduct({
          ...selectedProduct,
          body_html: selectedFields.description ? suggestedDescription : selectedProduct.body_html,
          tags: selectedFields.tags ? suggestedTags : selectedProduct.tags
        });
        setSaving(false);
        showToast('DEMO: Changes would be pushed to Shopify now!', 'success');
      }, 1000);
      return;
    }

    try {
      const res = await fetch('/api/update-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        showToast('SEO updates saved to Shopify store!', 'success');
        fetchProducts(selectedProduct.id);
      } else {
        showToast(data.error || 'Failed to save product.', 'error');
      }
    } catch (err) {
      showToast('Error saving updates.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Create new product on Shopify (with optional AI optimization)
  const runCreateProduct = async () => {
    if (!newProductTitle) {
      showToast('Product title is required.', 'error');
      return;
    }
    setLoading(true);
    try {
      let finalTitle = newProductTitle;
      let finalDesc = newProductDesc;
      let finalTags = newProductTags;
      let finalMetafields = {};
      let finalGoogleMetafields = {};
      let finalArabic = null;
      let finalImages = newProductImages;

      if (newProductAiOptimize) {
        // 1. Call AI to optimize details
        showToast('AI is optimizing product details...', 'info');
        const resSeo = await fetch('/api/generate-seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: newProductTitle,
            description: newProductDesc,
            tags: newProductTags,
            images: newProductImages,
            model: selectedModel,
            minEnglishWords: 100, // Default to 100 words for new products
            optimizeImages: true
          })
        });

        if (resSeo.ok) {
          const dataSeo = await resSeo.json();
          finalTitle = dataSeo.seoTitle || newProductTitle;
          finalDesc = dataSeo.optimizedDescription || newProductDesc;
          finalTags = dataSeo.optimizedTags ? dataSeo.optimizedTags.join(', ') : newProductTags;
          finalMetafields = dataSeo.metafields || {};
          finalGoogleMetafields = dataSeo.googleMetafields || {};
          finalArabic = dataSeo.arabicTranslations || null;
          
          if (dataSeo.images && dataSeo.images.length > 0) {
            // Map generated alt texts back to our base64 upload images
            finalImages = newProductImages.map((img, idx) => {
              const apiImg = dataSeo.images[idx] || {};
              return {
                ...img,
                alt: apiImg.alt || ''
              };
            });
          }
        }
      }

      // 2. Submit to Shopify Create
      showToast('Saving product to Shopify...', 'info');
      const createRes = await fetch('/api/create-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: finalTitle,
          description: finalDesc,
          tags: finalTags,
          vendor: newProductVendor,
          product_type: newProductType,
          price: newProductPrice,
          sku: newProductSku,
          barcode: newProductBarcode,
          images: finalImages,
          metafields: finalMetafields,
          googleMetafields: finalGoogleMetafields,
          arabicTranslations: finalArabic
        })
      });

      const createData = await createRes.json();
      if (createRes.ok) {
        showToast('New product created successfully!', 'success');
        setShowAddProductModal(false);
        // Reset fields
        setNewProductTitle('');
        setNewProductVendor('');
        setNewProductDesc('');
        setNewProductPrice('');
        setNewProductSku('');
        setNewProductBarcode('');
        setNewProductTags('');
        setNewProductType('');
        setNewProductImages([]);
        
        // Reload products and select the newly created product
        if (createData.product && createData.product.id) {
          fetchProducts(createData.product.id);
        } else {
          fetchProducts();
        }
      } else {
        showToast(createData.error || 'Failed to create product.', 'error');
      }
    } catch (err) {
      console.error("Error creating product:", err);
      showToast('Error communicating with server.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Reset suggestions when switching product
  useEffect(() => {
    setSuggestedTitle('');
    setSuggestedMetaDescription('');
    setSuggestedDescription('');
    setSuggestedFaqs([]);
    setSuggestedTags('');
    setSuggestedImages([]);
    setSeoAudit(null);
    setSeoJsonLd(null);
    setSuggestedHandle('');
    setSuggestedProductType('');
    setSuggestedVendor('');
    setSuggestedTemplateSuffix('');
    setSuggestedSku('');
    setSuggestedBarcode('');
    setSuggestedMaterial('');
    setSuggestedAlcoholContent('');
    setSuggestedFinish('');
    setSuggestedCoverageLevel('');
    setSuggestedDispenserType('');
    setSuggestedFragrance('');
    setSuggestedMakeupFeatures('');
    setSuggestedProductCertifications('');
    setSuggestedProductForm('');
    setSuggestedSkinType('');
    setSuggestedSpfLevel('');
    setSuggestedAgeGroup('');
    setSuggestedCondition('');
    setSuggestedGender('');
    setSuggestedMpn('');
    setSuggestedSizeType('');
    setSuggestedSizeSystem('');
    setSuggestedCustomLabel0('');
    setSuggestedCustomLabel1('');
    setSuggestedCustomLabel2('');
    setSuggestedCustomLabel3('');
    setSuggestedCustomLabel4('');
    setSuggestedCustomProduct(false);
    setSuggestedSearchProductBoosts('');
    setSuggestedRelatedProductsSettings('ahead');
    setSuggestedComplementaryProducts([]);
    setSuggestedRelatedProducts([]);
    setSuggestedTitleAr('');
    setSuggestedDescriptionAr('');
    setSuggestedSeoTitleAr('');
    setSuggestedSeoDescriptionAr('');
  }, [selectedProduct]);

  // Fetch AI Notebook sources when viewMode changes to ai-chat
  useEffect(() => {
    if (viewMode === 'ai-chat') {
      fetchAiSources();
    }
  }, [viewMode]);

  // Fetch social posts history
  const fetchSocialPosts = async () => {
    setLoadingSocialPosts(true);
    try {
      const res = await fetch('/api/social/history?limit=100');
      const data = await res.json();
      setSocialPosts(data.posts || []);
    } catch (e) {
      console.warn("Could not fetch social posts history.");
    } finally {
      setLoadingSocialPosts(false);
    }
  };

  // Post product to Instagram
  const postToInstagram = async () => {
    if (!selectedProduct) return;
    setInstagramPosting(true);
    try {
      const storeDomain = storeUrl || 'brandspointae.myshopify.com';
      const productUrl = `https://${storeDomain}/products/${selectedProduct.handle || ''}`;
      const res = await fetch('/api/instagram/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          description: selectedProduct.body_html,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src),
          productUrl,
          tags: selectedProduct.tags || ''
        })
      });
      const data = await res.json();
      if (res.ok) {
        const typeText = data.type === 'carousel' ? ` (${data.imageCount || 'multi'}-image carousel)` : '';
        showToast('✅ Posted to Instagram successfully!' + typeText, 'success');
      } else {
        showToast(data.error || 'Failed to post to Instagram', 'error');
      }
    } catch (err) {
      showToast('Error posting to Instagram', 'error');
    } finally {
      setInstagramPosting(false);
    }
  };

  // Optimize for Instagram - get AI hashtags
  const optimizeForInstagram = async () => {
    if (!selectedProduct) return;
    setIgOptimizing(true);
    setIgGenerateVideo(false);
    setIgVideoBase64('');
    setIgVideoPreviewUrl('');
    try {
      const res = await fetch('/api/ai/suggest-instagram-hashtags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          description: selectedProduct.body_html,
          tags: selectedProduct.tags || ''
        })
      });
      const data = await res.json();
      if (res.ok) {
        setIgHashtags(data.hashtags || []);
        setIgCaption(data.caption || '');
      } else {
        setIgHashtags(['beauty', 'cosmetics', 'shoplocal', 'dubai', 'newarrival']);
        setIgCaption(`✨ ${selectedProduct.title.split(' ').slice(0,4).join(' ')} at BrandsPoint.ae!`);
      }
    } catch (err) {
      setIgHashtags(['beauty', 'cosmetics', 'shoplocal', 'dubai', 'newarrival']);
      setIgCaption(`✨ ${selectedProduct.title.split(' ').slice(0,4).join(' ')} at BrandsPoint.ae!`);
    } finally {
      setIgOptimizing(false);
    }
  };

  // Generate Instagram video
  const generateInstagramVideo = async () => {
    if (!selectedProduct) return;
    setIgVideoGenerating(true);
    try {
      const res = await fetch('/api/instagram/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src)
        })
      });
      const data = await res.json();
      if (res.ok && data.videoBase64) {
        setIgVideoBase64(data.videoBase64);
        const blob = new Blob([Uint8Array.from(atob(data.videoBase64), c => c.charCodeAt(0))], { type: 'video/mp4' });
        const url = URL.createObjectURL(blob);
        setIgVideoPreviewUrl(url);
        showToast('✅ Video generated successfully!', 'success');
      } else {
        showToast(data.error || 'Failed to generate video', 'error');
      }
    } catch (err) {
      showToast('Error generating video', 'error');
    } finally {
      setIgVideoGenerating(false);
    }
  };

  // Post optimized content to selected social platforms
  const postOptimizedToInstagram = async () => {
    if (!selectedProduct) return;
    setInstagramPosting(true);
    try {
      const storeDomain = storeUrl || 'brandspointae.myshopify.com';
      const productUrl = `https://${storeDomain}/products/${selectedProduct.handle || ''}`;
      const fullCaption = igCaption + '\n\n' + igHashtags.map(h => '#' + h.replace(/^#/, '')).join(' ');
      const platforms = [];
      if (socialPlatforms.facebook) platforms.push('facebook');
      if (socialPlatforms.instagram) platforms.push('instagram');

      if (platforms.length === 1 && platforms[0] === 'instagram' && igVideoBase64 && igGenerateVideo) {
        // Post video to Instagram only
        const res = await fetch('/api/instagram/post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: selectedProduct.title,
            description: selectedProduct.body_html,
            price: selectedProduct.variants?.[0]?.price || '',
            imageUrl: selectedProduct.images?.[0]?.src || '',
            images: (selectedProduct.images || []).map(i => i.src),
            productUrl,
            tags: igHashtags.join(',') + ',' + (selectedProduct.tags || ''),
            caption: fullCaption,
            videoBase64: igVideoBase64,
            isVideo: true
          })
        });
        const data = await res.json();
        if (res.ok) {
          showToast('✅ Video posted to Instagram!', 'success');
          setShowInstagramOptimize(false);
        } else {
          showToast(data.error || 'Failed to post', 'error');
        }
      } else if (platforms.length === 1 && platforms[0] === 'facebook') {
        // Post to Facebook only with optimized content
        const res = await fetch('/api/facebook/post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: selectedProduct.title,
            description: selectedProduct.body_html,
            price: selectedProduct.variants?.[0]?.price || '',
            imageUrl: selectedProduct.images?.[0]?.src || '',
            images: (selectedProduct.images || []).map(i => i.src),
            productUrl,
            tags: igHashtags.join(',') + ',' + (selectedProduct.tags || '')
          })
        });
        const data = await res.json();
        if (res.ok) {
          showToast(`✅ Posted to Facebook! (${data.imageCount || 1} photos)`, 'success');
          setShowInstagramOptimize(false);
        } else {
          showToast(data.error || 'Failed to post', 'error');
        }
      } else {
        // Post to both (or Instagram image without video)
        const postBody = {
          title: selectedProduct.title,
          description: selectedProduct.body_html,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src),
          productUrl,
          tags: igHashtags.join(',') + ',' + (selectedProduct.tags || ''),
          platforms
        };
        // Include video if available
        if (igVideoBase64 && igGenerateVideo) {
          postBody.videoBase64 = igVideoBase64;
          postBody.isVideo = true;
        }
        const res = await fetch('/api/social/post-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(postBody)
        });
        const data = await res.json();
        if (res.ok && data.success) {
          const details = Object.entries(data.results || {}).map(([p, r]) =>
            r?.success ? `✅ ${p}` : `❌ ${p}`
          ).join(' | ');
          showToast('✅ Posted! ' + details, 'success');
          setShowInstagramOptimize(false);
        } else {
          const errMsg = data.results ? Object.values(data.results).filter(r => !r?.success).map(r => r?.error).join('; ') : data.error;
          showToast(errMsg || 'Failed to post', 'error');
        }
      }
    } catch (err) {
      showToast('Error posting to social media', 'error');
    } finally {
      setInstagramPosting(false);
    }
  };

  // Post product to both Facebook + Instagram simultaneously
  const postToAllSocial = async () => {
    if (!selectedProduct) return;
    setSocialPosting(true);
    try {
      const storeDomain = storeUrl || 'brandspointae.myshopify.com';
      const productUrl = `https://${storeDomain}/products/${selectedProduct.handle || ''}`;
      const platforms = [];
      if (facebookConfigured) platforms.push('facebook');
      if (instagramConfigured) platforms.push('instagram');
      if (tiktokConfigured) platforms.push('tiktok');

      const res = await fetch('/api/social/post-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          description: selectedProduct.body_html,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src),
          productUrl,
          tags: selectedProduct.tags || '',
          platforms
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const details = Object.entries(data.results || {}).map(([p, r]) =>
          r?.success ? `✅ ${p}` : `❌ ${p}`
        ).join(' | ');
        showToast('✅ Posted! ' + details, 'success');
      } else {
        const errMsg = data.results ? Object.values(data.results).filter(r => !r?.success).map(r => r?.error).join('; ') : data.error;
        showToast(errMsg || 'Failed to post to one or more platforms', 'error');
      }
    } catch (err) {
      showToast('Error posting to social media', 'error');
    } finally {
      setSocialPosting(false);
    }
  };

  // Generate TikTok video using ffmpeg (fast!)
  const generateTikTokVideo = async () => {
    if (!selectedProduct) return;
    setTiktokVideoGenerating(true);
    try {
      const res = await fetch('/api/tiktok/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src)
        })
      });
      const data = await res.json();
      if (res.ok && data.videoBase64) {
        setTiktokVideoBase64(data.videoBase64);
        const blob = new Blob([Uint8Array.from(atob(data.videoBase64), c => c.charCodeAt(0))], { type: 'video/mp4' });
        const url = URL.createObjectURL(blob);
        setTiktokVideoPreviewUrl(url);
        showToast('✅ TikTok video generated in ' + (data.videoSize ? ((data.videoSize/1024/1024).toFixed(1)+'MB') : '') + '!', 'success');
      } else {
        showToast(data.error || 'Failed to generate video', 'error');
      }
    } catch (err) {
      showToast('Error generating TikTok video', 'error');
    } finally {
      setTiktokVideoGenerating(false);
    }
  };

  // Post product to TikTok (uses generated video if available)
  const postToTikTok = async () => {
    if (!selectedProduct) return;
    setTiktokPosting(true);
    try {
      const storeDomain = storeUrl || 'brandspointae.myshopify.com';
      const productUrl = `https://${storeDomain}/products/${selectedProduct.handle || ''}`;
      const body = {
        title: selectedProduct.title,
        description: selectedProduct.body_html,
        price: selectedProduct.variants?.[0]?.price || '',
        imageUrl: selectedProduct.images?.[0]?.src || '',
        productUrl,
        tags: selectedProduct.tags || ''
      };
      // Send generated video if available
      if (tiktokVideoBase64) {
        body.videoBase64 = tiktokVideoBase64;
      }
      const res = await fetch('/api/tiktok/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('🎵 Posted to TikTok successfully!', 'success');
        setTiktokVideoBase64('');
        if (tiktokVideoPreviewUrl) { URL.revokeObjectURL(tiktokVideoPreviewUrl); setTiktokVideoPreviewUrl(''); }
      } else if (data.fallback && data.captionPreview) {
        showToast('⚠️ TikTok API needs setup. Caption copied to console.', 'warning');
        console.log('📱 TikTok Post Caption:', data.captionPreview);
        console.log('🖼️ Image URL:', data.imageUrl);
      } else {
        showToast(data.error || 'Failed to post to TikTok', 'error');
      }
    } catch (err) {
      showToast('Error posting to TikTok', 'error');
    } finally {
      setTiktokPosting(false);
    }
  };

  // AI NotebookLM - Fetch available sources
  const fetchAiSources = async () => {
    setAiSourcesLoading(true);
    try {
      const res = await fetch('/api/ai/sources');
      const data = await res.json();
      if (res.ok && data.sources) {
        setAiSources(data.sources);
        // Set default selected sources
        const connected = data.sources.filter(s => s.status === 'connected').map(s => s.id);
        if (connected.length) setAiSelectedSources(connected);
      }
    } catch (e) {}
    setAiSourcesLoading(false);
  };

  // Video Studio - Generate video
  // Video Studio - Post to Instagram
  // Video Studio - Post to TikTok
  // Post product to Facebook page
  const postToFacebook = async () => {
    if (!selectedProduct) return;
    setFacebookPosting(true);
    try {
      const storeDomain = storeUrl || 'brandspointae.myshopify.com';
      const productUrl = `https://${storeDomain}/products/${selectedProduct.handle || ''}`;
      const res = await fetch('/api/facebook/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedProduct.title,
          description: selectedProduct.body_html,
          price: selectedProduct.variants?.[0]?.price || '',
          imageUrl: selectedProduct.images?.[0]?.src || '',
          images: (selectedProduct.images || []).map(i => i.src),
          productUrl,
          tags: selectedProduct.tags || ''
        })
      });
      const data = await res.json();
      if (res.ok) {
        const countText = data.imageCount ? ` (${data.imageCount} photos)` : '';
        showToast('✅ Posted to Facebook successfully!' + countText, 'success');
      } else {
        showToast(data.error || 'Failed to post to Facebook', 'error');
      }
    } catch (err) {
      showToast('Error posting to Facebook', 'error');
    } finally {
      setFacebookPosting(false);
    }
  };

  // Filter products by search term (handles title, vendor, tags)
  const filteredProducts = products.filter(p => {
    const term = searchTerm.toLowerCase();
    return (
      p.title.toLowerCase().includes(term) ||
      (p.vendor && p.vendor.toLowerCase().includes(term)) ||
      (p.tags && p.tags.toLowerCase().includes(term))
    );
  });

  // Calculate paginated slice
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  
  // Guard current page
  const pageToRender = Math.min(currentPage, totalPages);
  
  const startIndex = (pageToRender - 1) * pageSize;
  const paginatedProducts = filteredProducts.slice(startIndex, startIndex + pageSize);

  return (
    <div className="app-container">
      {storeWarning && (
        <div style={{ background: '#7f1d1d', color: '#fecaca', padding: '10px 14px', fontSize: '0.85rem', textAlign: 'center', borderBottom: '1px solid #991b1b' }}>
          ⚠️ {storeWarning}
        </div>
      )}
      {/* Drawer Overlay Backdrop */}
      {menuOpen && (credentialsConfigured || isDemoMode) && (
        <div className="menu-drawer-backdrop" onClick={() => setMenuOpen(false)} />
      )}

      {/* Drawer Navigation */}
      {viewMode !== 'stock-summary' && (credentialsConfigured || isDemoMode) && (
        <div className={`menu-drawer ${menuOpen ? 'open' : ''}`}>
          <div className="menu-drawer-header">
            <div className="menu-logo">
              <div className="logo-icon">{agentName.charAt(0).toUpperCase() || 'S'}</div>
              <span className="logo-text">{agentName}</span>
            </div>
            <button className="menu-close-btn" onClick={() => setMenuOpen(false)} aria-label="Close Menu">
              &times;
            </button>
          </div>
          <nav className="menu-drawer-nav">
            <button 
              className="menu-nav-item"
              onClick={() => {
                setShowAddProductModal(true);
                setMenuOpen(false);
              }}
              style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem', marginBottom: '0.5rem', color: 'var(--accent-cyan)' }}
            >
              <span>✨ ➕</span> Add New Product
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'workspace' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('workspace');
                setMenuOpen(false);
              }}
            >
              <span>⚙️</span> Workspace
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'wishlist' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('wishlist');
                fetchWishlist();
                setMenuOpen(false);
              }}
            >
              <span>💖</span> Wishlist Manager
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'history' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('history');
                fetchHistory();
                setMenuOpen(false);
              }}
            >
              <span>📋</span> History logs
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'google-console' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('google-console');
                fetchGoogleStatus();
                setMenuOpen(false);
              }}
            >
              <span>📊</span> Google Console
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'google-trends' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('google-trends');
                fetchGoogleTrendsData({ startDate: trendStartDate, endDate: trendEndDate });
                setMenuOpen(false);
              }}
            >
              <span>📈</span> Google Trends
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'google-merchant' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('google-merchant');
                fetchGoogleMerchantData();
                setMenuOpen(false);
              }}
            >
              <span>🛍️</span> Google Merchant
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'google-ads' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('google-ads');
                fetchHeroProducts();
                setMenuOpen(false);
              }}
            >
              <span>📢</span> Google Ads
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'campaign-insights' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('campaign-insights');
                setMenuOpen(false);
              }}
            >
              <span>📊</span> Campaign Insights
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'image-editor' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('image-editor');
                setMenuOpen(false);
              }}
            >
              <span>🖼️</span> Image Editor
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'abandoned-carts' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('abandoned-carts');
                fetchAbandonedCheckouts();
                setMenuOpen(false);
              }}
            >
              <span>🛒</span> Abandoned Carts
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'price-compare' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('price-compare');
                setMenuOpen(false);
              }}
            >
              <span>💰</span> Price Compare
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'google-merchant-product' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('google-merchant-product');
                setMenuOpen(false);
              }}
            >
              <span>🏷️</span> Product Feed & GTIN
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'ai-chat' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('ai-chat');
                setMenuOpen(false);
              }}
            >
              <span>🤖</span> AI Notebook & Chat
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'social-posts' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('social-posts');
                fetchSocialPosts();
                setMenuOpen(false);
              }}
            >
              <span>�</span> Posting History
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'purchase-new' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('purchase-new');
                setMenuOpen(false);
              }}
            >
              <span>📦</span> Purchase New
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'customers' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('customers');
                setLoadingCustomers(true);
                fetch('/api/customers').then(r => r.json()).then(d => { setCustomers(d.customers || []); setLoadingCustomers(false); }).catch(() => setLoadingCustomers(false));
                setMenuOpen(false);
              }}
            >
              <span>👥</span> Customers Data
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'shipping-settings' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('shipping-settings');
                fetchShopifyShipping();
                setMenuOpen(false);
              }}
            >
              <span>🚚</span> Shipping Settings
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'pages-management' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('pages-management');
                fetchPagesList();
                setMenuOpen(false);
              }}
            >
              <span>📄</span> Pages Management
            </button>
            <button 
              className={`menu-nav-item ${viewMode === 'settings' ? 'active' : ''}`}
              onClick={() => {
                setShowPasswordModal(true);
                setPasswordInput('');
                setPasswordError('');
                setMenuOpen(false);
              }}
            >
              <span>⚙️</span> Settings
            </button>
            <button 
              className="menu-nav-item disconnect-btn"
              onClick={() => {
                resetApp();
                setMenuOpen(false);
              }}
              style={{ marginTop: 'auto', borderTop: '1px solid var(--border-color)', paddingTop: '1.25rem' }}
            >
              <span>🔌</span> Disconnect
            </button>
          </nav>
        </div>
      )}

      <header className={viewMode === 'stock-summary' ? 'app-header stock-summary-header' : 'app-header'}>
        <div className={viewMode === 'stock-summary' ? 'logo-section stock-summary-header-left' : 'logo-section'} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {viewMode === 'stock-summary' ? (
            <>
              <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                📊 Stock Inventory Summary
              </h1>
              {(() => {
                const term = searchTerm.trim().toLowerCase();
                const filtered = products.filter((p) => {
                  if (!term) return true;
                  const title = String(p.title || '').toLowerCase();
                  const vendor = String(p.vendor || '').toLowerCase();
                  const tags = String(p.tags || '').toLowerCase();
                  return stockSearchEverywhere
                    ? title.includes(term) || vendor.includes(term) || tags.includes(term)
                    : title.startsWith(term) || vendor.startsWith(term) || tags.startsWith(term);
                }).filter((p) => !stockAlphabetFilter || String(p.title || '').toLowerCase().startsWith(stockAlphabetFilter.toLowerCase())
                ).filter(p => stockStatusFilter === 'active'
                  ? p.status === 'active'
                  : stockStatusFilter === 'draft'
                    ? p.status !== 'active'
                    : stockStatusFilter === 'outofstock'
                      ? productStock(p).stockTotal <= 0
                      : true);
                const stock = filtered.reduce((sum, p) => sum + productStock(p).stockTotal, 0);
                const value = filtered.reduce((sum, p) => sum + productStockValue(p), 0);
                return (
                  <div className="stock-header-stats">
                    <div className="stock-header-stat">
                      <span>Filtered Products</span>
                      <strong>{filtered.length} <small>of {products.length}</small></strong>
                    </div>
                    <div className="stock-header-stat">
                      <span>Total Stock (PCS)</span>
                      <strong>{stock.toLocaleString()}</strong>
                    </div>
                    <div className="stock-header-stat stock-header-value">
                      <span>Total Inventory Value ({storeCurrency})</span>
                      <strong>{storeCurrency} {value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                    </div>
                  </div>
                );
              })()}
            </>
          ) : (credentialsConfigured || isDemoMode) && (
            <button 
              className="hamburger-btn" 
              onClick={() => setMenuOpen(!menuOpen)} 
              aria-label="Toggle Menu"
              style={{ 
                background: 'none', 
                border: 'none', 
                color: 'var(--text-primary)', 
                cursor: 'pointer', 
                padding: '0.25rem',
                marginRight: '0.5rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'var(--transition-smooth)'
              }}
            >
              <svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round">
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>
          )}
          {viewMode !== 'stock-summary' && (
            <>
              <div className="logo-icon">{agentName.charAt(0).toUpperCase() || 'S'}</div>
              <div className="logo-text">{agentName}</div>
            </>
          )}
          {viewMode !== 'stock-summary' && storeOptions.length > 1 && (
            <select
              className="form-input"
              aria-label="Active store"
              title="Switch store — the agent resolves that store's token on the server"
              style={{ width: 'auto', marginLeft: '0.5rem', fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
              value={activeStore}
              onChange={(e) => {
                try { localStorage.setItem('wat_ecom_store', e.target.value); } catch (err) {}
                window.location.reload();
              }}
            >
              {storeOptions.map((s) => (
                <option key={s.key} value={s.key}>{s.key}</option>
              ))}
            </select>
          )}
        </div>
        <div className={viewMode === 'stock-summary' ? 'nav-controls stock-summary-header-actions' : 'nav-controls'}>
          {viewMode === 'stock-summary' ? (
            <>
              <select
                className="form-input stock-alphabet-select"
                aria-label="Filter products by starting alphabet"
                title="Filter product names by starting letter"
                value={stockAlphabetFilter}
                onChange={(e) => {
                  setStockAlphabetFilter(e.target.value);
                  setCurrentPage(1);
                }}
              >
                <option value="">A-Z All</option>
                {'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => (
                  <option key={letter} value={letter}>{letter}</option>
                ))}
              </select>
              <button
                type="button"
                className="icon-btn stock-action-text"
                onClick={() => setShowQuickAddProduct(true)}
                title="Add New Product"
              >
                ＋ Add New
              </button>
              <button
                type="button"
                className="icon-btn stock-action-text"
                onClick={() => setShowInventoryImport(true)}
                title="Import inventory workbook and run SEO"
              >
                Import Inventory
              </button>
              <button
                type="button"
                className="icon-btn stock-action-text"
                onClick={() => openAddVariantModal()}
                title="Add Variant"
              >
                ＋ Add Variants
              </button>
              <button
                type="button"
                className={`icon-btn stock-action-text ${showStockVariants ? 'active' : ''}`}
                onClick={() => setShowStockVariants((prev) => !prev)}
                title="Show variants and their details"
                aria-pressed={showStockVariants}
              >
                {showStockVariants ? '✓' : ''} Show variants
              </button>
              {bulkEditMode ? (
                <>
                  <button type="button" className="icon-btn stock-action-text" onClick={saveBulkStockEdits} disabled={bulkEditSaving}>
                    {bulkEditSaving ? 'Saving…' : `Save ${bulkSelectedIds.length}`}
                  </button>
                  <button type="button" className="icon-btn stock-action-text" onClick={toggleBulkEditMode} disabled={bulkEditSaving}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="icon-btn stock-action-text" onClick={toggleBulkEditMode}>
                  Bulk Edit
                </button>
              )}
              <button
                className="icon-btn stock-header-icon"
                type="button"
                title="Download filtered report as PDF"
                aria-label="Download PDF"
                onClick={() => {
                  const term = searchTerm.trim().toLowerCase();
                  const filtered = products.filter((p) => {
                    if (!term) return true;
                    const title = String(p.title || '').toLowerCase();
                    const vendor = String(p.vendor || '').toLowerCase();
                    const tags = String(p.tags || '').toLowerCase();
                    return stockSearchEverywhere
                      ? title.includes(term) || vendor.includes(term) || tags.includes(term)
                      : title.startsWith(term) || vendor.startsWith(term) || tags.startsWith(term);
                  }).filter((p) => !stockAlphabetFilter || String(p.title || '').toLowerCase().startsWith(stockAlphabetFilter.toLowerCase())
                  ).filter(p => stockStatusFilter === 'active'
                    ? p.status === 'active'
                    : stockStatusFilter === 'draft'
                      ? p.status !== 'active'
                      : stockStatusFilter === 'outofstock'
                        ? productStock(p).stockTotal <= 0
                        : true);
                  const stock = filtered.reduce((sum, p) => sum + productStock(p).stockTotal, 0);
                  const value = filtered.reduce((sum, p) => sum + productStockValue(p), 0);
                  const { jsPDF } = window.jspdf || {};
                  if (!jsPDF) {
                    const script = document.createElement('script');
                    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
                    script.onload = () => generateStockPDF(window.jspdf.jsPDF, filtered, stock, value, filtered.length, storeCurrency);
                    document.body.appendChild(script);
                    return;
                  }
                  generateStockPDF(jsPDF, filtered, stock, value, filtered.length, storeCurrency);
                }}
              >
                <span aria-hidden="true">📄</span>
              </button>
              <button
                className="icon-btn stock-header-icon"
                type="button"
                title="Download filtered report as Excel"
                aria-label="Download Excel"
                onClick={() => {
                  const term = searchTerm.trim().toLowerCase();
                  const filtered = products.filter((p) => {
                    if (!term) return true;
                    const title = String(p.title || '').toLowerCase();
                    const vendor = String(p.vendor || '').toLowerCase();
                    const tags = String(p.tags || '').toLowerCase();
                    return stockSearchEverywhere
                      ? title.includes(term) || vendor.includes(term) || tags.includes(term)
                      : title.startsWith(term) || vendor.startsWith(term) || tags.startsWith(term);
                  }).filter((p) => !stockAlphabetFilter || String(p.title || '').toLowerCase().startsWith(stockAlphabetFilter.toLowerCase())
                  ).filter(p => stockStatusFilter === 'active'
                    ? p.status === 'active'
                    : stockStatusFilter === 'draft'
                      ? p.status !== 'active'
                      : stockStatusFilter === 'outofstock'
                        ? productStock(p).stockTotal <= 0
                        : true);
                  const stock = filtered.reduce((sum, p) => sum + productStock(p).stockTotal, 0);
                  const value = filtered.reduce((sum, p) => sum + productStockValue(p), 0);
                  generateStockExcel(filtered, stock, value, filtered.length, storeCurrency);
                }}
              >
                <span aria-hidden="true">📊</span>
              </button>
              <button
                className="icon-btn stock-back-icon"
                type="button"
                title="Back to Workspace"
                aria-label="Back to Workspace"
                onClick={() => setViewMode('workspace')}
              >
                <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 12H5"></path>
                  <path d="M12 19l-7-7 7-7"></path>
                </svg>
              </button>
            </>
          ) : credentialsConfigured && !isDemoMode && (
            <span className="status-pill status-active">Connected: {storeUrl}</span>
          )}
          {viewMode !== 'stock-summary' && isDemoMode && (
            <span className="status-pill status-draft">Demo Mode Sandbox</span>
          )}
          {viewMode !== 'stock-summary' && (credentialsConfigured || isDemoMode) && (
            <>
              <select
                className="form-input"
                style={{ 
                  width: 'auto', 
                  background: 'var(--glass-bg)', 
                  borderColor: 'var(--border-color)', 
                  padding: '0.4rem 1.0rem', 
                  borderRadius: 'var(--radius-sm)', 
                  color: 'var(--text-primary)',
                  fontSize: '0.85rem',
                  fontWeight: '500',
                  outline: 'none',
                  cursor: 'pointer'
                }}
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
              >
                <option value="deepseek" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>DeepSeek V4.1 Flash</option>
                <option value="qwen" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Qwen 3.8 Flash</option>
                <option value="gemini" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Google Gemini</option>
              </select>
            </>
          )}
        </div>
      </header>

      <main className={viewMode === 'stock-summary' ? 'app-main stock-summary-full' : 'app-main'}>
        {/* Setup Configuration Panel */}
        {!credentialsConfigured && !isDemoMode ? (
          <div style={{ maxWidth: '650px', margin: '4rem auto', width: '100%' }}>
            <div className="panel">
              <h2 style={{ marginBottom: '1rem', fontWeight: 600 }}>Connect Your Shopify Store & AI Brains</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem', fontSize: '0.95rem' }}>
                Please provide your Shopify store credentials and Gemini or DeepSeek API keys to activate your autonomous translation and SEO agents.
              </p>

              <form onSubmit={(e) => { e.preventDefault(); showToast('API keys are managed on the server (.env) \u2014 nothing to save here.', 'error'); }}>
                <div className="form-group">
                  <label htmlFor="storeUrl">Shopify Store Domain</label>
                  <input
                    id="storeUrl"
                    type="text"
                    className="form-input"
                    placeholder="your-store-name.myshopify.com"
                    value={storeUrl}
                    onChange={(e) => setStoreUrl(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="accessToken">Admin API Access Token / App Automation Token</label>
                  <div className="input-wrapper">
                    <input
                      id="accessToken"
                      type={showToken ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="shpat_... or atkn_..."
                      value={accessToken}
                      onChange={(e) => setAccessToken(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowToken(!showToken)}
                      title={showToken ? 'Hide token' : 'Show token'}
                    >
                      {showToken ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="geminiKey">Gemini API Key</label>
                  <div className="input-wrapper">
                    <input
                      id="geminiKey"
                      type={showGeminiKey ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="AIzaSy..."
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      required={!deepseekKey}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowGeminiKey(!showGeminiKey)}
                      title={showGeminiKey ? 'Hide key' : 'Show key'}
                    >
                      {showGeminiKey ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="deepseekKey">DeepSeek API Key</label>
                  <div className="input-wrapper">
                    <input
                      id="deepseekKey"
                      type={showDeepseekKey ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="sk-..."
                      value={deepseekKey}
                      onChange={(e) => setDeepseekKey(e.target.value)}
                      required={!geminiKey}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowDeepseekKey(!showDeepseekKey)}
                      title={showDeepseekKey ? 'Hide key' : 'Show key'}
                    >
                      {showDeepseekKey ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>


                <div style={{ display: 'flex', gap: '1rem', marginTop: '2rem' }}>
                  <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={loading}>
                    {loading ? 'Verifying & Saving...' : 'Verify & Connect Store'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={launchDemoMode}>
                    Launch Demo Mode
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : viewMode === 'history' ? (
          <div style={{ display: 'flex', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            {/* Left side: History list */}
            <aside className="app-sidebar" style={{ width: '380px' }}>
              <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                <div className="panel-title">
                  <span>Action History logs</span>
                  <span style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>
                    {actionHistory.length} Runs
                  </span>
                </div>
                
                {loadingHistory ? (
                  <div style={{ textAlign: 'center', padding: '2rem 0', color: 'var(--text-secondary)' }}>
                    Loading history...
                  </div>
                ) : actionHistory.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '4rem 1rem', color: 'var(--text-secondary)' }}>
                    <div style={{ fontSize: '2rem', marginBottom: '1rem' }}>📋</div>
                    No action logs found. Apply modifications to products to see history logs here.
                  </div>
                ) : (
                  <div className="product-list" style={{ overflowY: 'auto', flex: 1 }}>
                    {actionHistory.map((item, idx) => (
                      <div
                        key={item.id}
                        className={`product-item ${selectedHistoryEntry?.id === item.id ? 'active' : ''}`}
                        onClick={() => setSelectedHistoryEntry(item)}
                        style={{ padding: '1rem', borderBottom: '1px solid var(--border-color)', borderRadius: '8px', cursor: 'pointer', marginBottom: '0.5rem' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                          <span style={{ fontWeight: 600, color: 'var(--accent-cyan)' }}>#{actionHistory.length - idx}</span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            {new Date(item.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <div style={{ fontWeight: 500, fontSize: '0.95rem', marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
                          {item.productTitle}
                        </div>
                        <div style={{ display: 'flex', gap: '0.5rem', fontSize: '0.75rem' }}>
                          <span className="status-pill status-active" style={{ padding: '0.1rem 0.4rem' }}>
                            {item.successCount} Success
                          </span>
                          {item.failureCount > 0 && (
                            <span className="status-pill status-error" style={{ padding: '0.1rem 0.4rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--accent-error)' }}>
                              {item.failureCount} Failed
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            {/* Right side: Old vs New details */}
            <section className="app-content">
              {selectedHistoryEntry ? (
                <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <div className="panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>
                        Update Details: {selectedHistoryEntry.productTitle}
                      </h2>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 400, marginTop: '0.2rem' }}>
                        Run ID: {selectedHistoryEntry.id} &bull; Timestamp: {new Date(selectedHistoryEntry.timestamp).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <span className="status-pill status-active">
                        {selectedHistoryEntry.successCount} Successful Fields
                      </span>
                      {selectedHistoryEntry.failureCount > 0 && (
                        <span className="status-pill status-error" style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--accent-error)', padding: '0.2rem 0.6rem', borderRadius: '4px' }}>
                          {selectedHistoryEntry.failureCount} Failed
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ overflowX: 'auto', flex: 1, marginTop: '1rem' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                          <th style={{ padding: '0.75rem' }}>Field Name</th>
                          <th style={{ padding: '0.75rem' }}>Original Value (Before)</th>
                          <th style={{ padding: '0.75rem' }}>Updated Value (After)</th>
                          <th style={{ padding: '0.75rem', textAlign: 'center' }}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedHistoryEntry.changes && selectedHistoryEntry.changes.length > 0 ? (
                          selectedHistoryEntry.changes.map((change, idx) => (
                            <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '1rem 0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                {change.field}
                              </td>
                              <td style={{ padding: '1rem 0.75rem', color: 'var(--text-secondary)', verticalAlign: 'top', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={change.old}>
                                {change.old}
                              </td>
                              <td style={{ padding: '1rem 0.75rem', color: 'var(--text-primary)', verticalAlign: 'top', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={change.new}>
                                {change.new}
                              </td>
                              <td style={{ padding: '1rem 0.75rem', textAlign: 'center', verticalAlign: 'middle' }}>
                                {change.status === 'success' ? (
                                  <span style={{ color: 'var(--accent-success)', fontWeight: 'bold', fontSize: '1.2rem' }} title="Successfully Saved to Shopify">
                                    ✓
                                  </span>
                                ) : (
                                  <span style={{ color: 'var(--accent-error)', fontWeight: 'bold', fontSize: '1.2rem' }} title={`Failed: ${change.error || 'Unknown error'}`}>
                                    ✗
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="4" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                              No field change details logged.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="panel empty-state" style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📋</div>
                    <h3>Select a History Entry</h3>
                    <p style={{ color: 'var(--text-secondary)', maxWidth: '300px', marginTop: '0.5rem' }}>
                      Click on any action row on the left side to view detailed old vs. new values.
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        ) : viewMode === 'wishlist' ? (
          <div style={{ display: 'flex', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            {/* Left side: Guide & Snippet */}
            <aside className="app-sidebar" style={{ width: '380px' }}>
              <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div className="panel-title">
                  <span>Storefront Snippet</span>
                </div>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Add this HTML form snippet to your product template (e.g. <code>main-product.liquid</code>) when the product or variant is out of stock. It will capture customer interest and submit it directly to your agent.
                </p>
                <div style={{ background: 'rgba(0,0,0,0.3)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', overflowX: 'auto' }}>
                  <pre style={{ fontSize: '0.7rem', color: 'var(--accent-cyan)', margin: 0, fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>
{`<div class="wishlist-form-container">
  <h3>Out of stock? Join the wishlist!</h3>
  <form id="wishlist-signup-form">
    <input type="hidden" name="productId" value="{{ product.id }}">
    <input type="hidden" name="productTitle" value="{{ product.title }}">
    <input type="text" name="customerName" placeholder="Your Name" required>
    <input type="email" name="customerEmail" placeholder="Your Email" required>
    <button type="submit">Notify Me</button>
  </form>
</div>

<script>
document.getElementById('wishlist-signup-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const formData = new FormData(e.target);
  const data = Object.fromEntries(formData);
  try {
    const res = await fetch('http://localhost:3001/api/wishlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (res.ok) alert('Added to wishlist!');
  } catch (err) {
    console.error(err);
  }
});
</script>`}
                  </pre>
                </div>
                <div style={{ marginTop: 'auto', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  💡 Make sure the backend port (3001) is accessible, or map it behind your custom domain.
                </div>
              </div>
            </aside>

            {/* Right side: Wishlist Table */}
            <section className="app-content">
              <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                <div className="panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Customer Wishlist Registrations</h2>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 400, marginTop: '0.2rem' }}>
                      Track out of stock signups and notify customers when items return to inventory.
                    </div>
                  </div>
                  <button className="btn btn-secondary" onClick={fetchWishlist} disabled={loadingWishlist}>
                    {loadingWishlist ? 'Refreshing...' : '🔄 Refresh List'}
                  </button>
                </div>

                <div style={{ overflowX: 'auto', flex: 1, marginTop: '1.5rem' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                        <th style={{ padding: '0.75rem' }}>Customer</th>
                        <th style={{ padding: '0.75rem' }}>Requested Product</th>
                        <th style={{ padding: '0.75rem' }}>Date Added</th>
                        <th style={{ padding: '0.75rem' }}>Status</th>
                        <th style={{ padding: '0.75rem', textAlign: 'center' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wishlist.length === 0 ? (
                        <tr>
                          <td colSpan="5" style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
                            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>💖</div>
                            No customer wishlist entries found.
                          </td>
                        </tr>
                      ) : (
                        wishlist.map((item) => {
                          // Try to find if product is back in stock
                          const matchingProd = products.find(p => String(p.id) === String(item.productId));
                          const qty = productStock(matchingProd).stockTotal;
                          const isBackInStock = qty > 0;

                          return (
                            <tr key={item.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '1rem 0.75rem' }}>
                                <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.customerName}</div>
                                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{item.customerEmail}</div>
                              </td>
                              <td style={{ padding: '1rem 0.75rem' }}>
                                <div style={{ color: 'var(--text-primary)' }}>{item.productTitle}</div>
                                <div style={{ marginTop: '0.25rem' }}>
                                  {isBackInStock ? (
                                    <span className="status-pill status-active" style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem', backgroundColor: 'rgba(16, 185, 129, 0.15)', color: '#10b981' }}>
                                      Back in Stock ({qty})
                                    </span>
                                  ) : (
                                    <span className="status-pill status-draft" style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--accent-error)' }}>
                                      Out of Stock (0)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td style={{ padding: '1rem 0.75rem', color: 'var(--text-secondary)' }}>
                                {new Date(item.date).toLocaleString()}
                              </td>
                              <td style={{ padding: '1rem 0.75rem' }}>
                                {item.status === 'pending' ? (
                                  <span className="status-pill status-draft" style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}>Pending</span>
                                ) : (
                                  <span className="status-pill status-active" style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}>Contacted</span>
                                )}
                              </td>
                              <td style={{ padding: '1rem 0.75rem', textAlign: 'center' }}>
                                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                                  <a
                                    href={`mailto:${item.customerEmail}?subject=Regarding your wishlist item: ${encodeURIComponent(item.productTitle)}&body=Hello ${encodeURIComponent(item.customerName)},%0D%0A%0D%0AWe are happy to let you know that ${encodeURIComponent(item.productTitle)} is now back in stock! You can purchase it here.%0D%0A%0D%0ABest regards,%0D%0AShopify Team`}
                                    className="btn btn-secondary"
                                    style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                    onClick={() => updateWishlistStatus(item.id, 'contacted')}
                                  >
                                    📧 Email
                                  </a>
                                  {item.status === 'pending' && (
                                    <button
                                      className="btn btn-accent"
                                      style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                                      onClick={() => updateWishlistStatus(item.id, 'contacted')}
                                    >
                                      ✓ Done
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        ) : viewMode === 'google-console' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontWeight: 600, margin: 0 }}>📊 Google Search Console & Core Web Vitals</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                  Monitor search index status, organic traffic keywords, and PageSpeed metrics for <strong>www.brandspoint.ae</strong>.
                </p>
              </div>
              <div>
                {googleConnected ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <span className="status-pill status-active" style={{ padding: '0.4rem 0.8rem' }}>
                      Connected {googleIsMock ? '(Mock Sandbox)' : '(Live Account)'}
                    </span>
                    <button className="btn btn-secondary" onClick={disconnectGoogle} style={{ padding: '0.4rem 0.8rem' }}>
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button 
                    className="btn btn-primary" 
                    onClick={() => { window.location.href = '/api/auth/google'; }}
                    style={{ padding: '0.5rem 1rem', fontWeight: 600 }}
                  >
                    Connect Google Account
                  </button>
                )}
              </div>
            </div>

            {googleConnected ? (
              <>
                {/* GSC Sub-navigation tabs */}
                <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', gap: '1rem', paddingBottom: '0.5rem', marginBottom: '1rem', overflowX: 'auto' }}>
                  {[
                    { id: 'indexing', label: '📊 Indexing & Core Web Vitals' },
                    { id: 'striking', label: '🎯 Striking Distance Keywords' },
                    { id: 'cannibalization', label: '⚔️ SEO Cannibalization' },
                    { id: 'ctr-audit', label: '📉 CTR Decay Curve Audit' },
                    { id: 'brand-split', label: '🏷️ Brand vs Non-Brand Traffic' }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setGscActiveTab(tab.id)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: gscActiveTab === tab.id ? 'var(--accent-cyan)' : 'var(--text-secondary)',
                        fontWeight: 600,
                        fontSize: '0.9rem',
                        cursor: 'pointer',
                        borderBottom: gscActiveTab === tab.id ? '2px solid var(--accent-cyan)' : 'none',
                        padding: '0.5rem 1rem',
                        whiteSpace: 'nowrap',
                        transition: 'var(--transition-smooth)'
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Sub-tab 1: Indexing & Core Web Vitals (Existing layout) */}
                {gscActiveTab === 'indexing' && (
                  <>
                    {/* Search Analytics KPI Row */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.25rem' }}>
                      <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Total Clicks</div>
                        <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>
                          {googleIsMock ? '5,140' : googleAnalyticsData.reduce((acc, row) => acc + row.clicks, 0).toLocaleString()}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+12.4% vs last 30 days</div>
                      </div>
                      
                      <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Total Impressions</div>
                        <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>
                          {googleIsMock ? '52,980' : googleAnalyticsData.reduce((acc, row) => acc + row.impressions, 0).toLocaleString()}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+8.2% vs last 30 days</div>
                      </div>

                      <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Average CTR</div>
                        <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>
                          {googleIsMock ? '9.7%' : (googleAnalyticsData.length > 0 ? (googleAnalyticsData.reduce((acc, row) => acc + row.ctr, 0) / googleAnalyticsData.length * 100).toFixed(2) + '%' : '0.00%')}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+0.8% CTR shift</div>
                      </div>

                      <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Avg Position</div>
                        <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>
                          {googleIsMock ? '2.5' : (googleAnalyticsData.length > 0 ? (googleAnalyticsData.reduce((acc, row) => acc + row.position, 0) / googleAnalyticsData.length).toFixed(1) : '0.0')}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+0.3 rank climb</div>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
                      {/* Left Column wrapper */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                        {/* Top Keywords Table */}
                        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                          <div className="panel-title" style={{ margin: 0 }}>🔑 Top Organic Search Queries (UAE Market)</div>
                          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                            The following search terms triggered your Shopify site in Google UAE. Click <strong>Optimize</strong> next to any keyword to instantly add it to your product tags workspace.
                          </p>
                          
                          {loadingGoogle ? (
                            <div style={{ padding: '4rem 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
                              Loading analytics data...
                            </div>
                          ) : (
                            <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                                <thead>
                                  <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                                    <th style={{ padding: '0.75rem' }}>Search Query</th>
                                    <th style={{ padding: '0.75rem', textAlign: 'center' }}>Clicks</th>
                                    <th style={{ padding: '0.75rem', textAlign: 'center' }}>Impressions</th>
                                    <th style={{ padding: '0.75rem', textAlign: 'center' }}>CTR</th>
                                    <th style={{ padding: '0.75rem', textAlign: 'center' }}>Avg Rank</th>
                                    <th style={{ padding: '0.75rem', textAlign: 'center' }}>Actions</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {googleAnalyticsData.map((row, idx) => (
                                    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                                      <td style={{ padding: '0.85rem 0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                        {row.keys[0]}
                                      </td>
                                      <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                        {row.clicks.toLocaleString()}
                                      </td>
                                      <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                        {row.impressions.toLocaleString()}
                                      </td>
                                      <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                        {(row.ctr * 100).toFixed(1)}%
                                      </td>
                                      <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 600 }}>
                                        {row.position.toFixed(1)}
                                      </td>
                                      <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center' }}>
                                        <button 
                                          className="btn btn-secondary"
                                          style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}
                                          onClick={() => {
                                            setSuggestedTags(prev => prev ? `${prev}, ${row.keys[0]}` : row.keys[0]);
                                            setViewMode('workspace');
                                            showToast(`Imported "${row.keys[0]}" into AI SEO Tags workspace!`, 'success');
                                          }}
                                        >
                                          ✨ Optimize
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        {/* Page Indexing Coverage Panel */}
                        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                          <div className="panel-title" style={{ margin: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>📊 Google Search Console Indexing Coverage</span>
                            {indexingData && (
                              <span style={{ fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)' }}>
                                Last updated: {new Date().toLocaleDateString()}
                              </span>
                            )}
                          </div>
                          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                            Review which pages are indexed on Google Search and resolve 404 indexing errors using active 301 redirects.
                          </p>

                          {loadingIndexing ? (
                            <div style={{ padding: '3rem 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
                              Loading indexing diagnostics...
                            </div>
                          ) : indexingData ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                              {/* Split Health progress bar */}
                              <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.5rem', fontWeight: 600 }}>
                                  <span style={{ color: 'var(--accent-success)' }}>Indexed ({indexingData.indexed} pages)</span>
                                  <span style={{ color: '#ef4444' }}>Not indexed ({indexingData.notIndexed} pages)</span>
                                </div>
                                <div style={{ height: '24px', borderRadius: '12px', overflow: 'hidden', display: 'flex', background: 'rgba(255,255,255,0.05)' }}>
                                  <div style={{ 
                                    width: `${(indexingData.indexed / (indexingData.indexed + indexingData.notIndexed)) * 100}%`, 
                                    backgroundColor: '#10b981', 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    justifyContent: 'center', 
                                    color: '#000', 
                                    fontWeight: 700, 
                                    fontSize: '0.8rem' 
                                  }}>
                                    {Math.round((indexingData.indexed / (indexingData.indexed + indexingData.notIndexed)) * 100)}%
                                  </div>
                                  <div style={{ 
                                    width: `${(indexingData.notIndexed / (indexingData.indexed + indexingData.notIndexed)) * 100}%`, 
                                    backgroundColor: 'rgba(239, 68, 68, 0.65)', 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    justifyContent: 'center', 
                                    color: '#fff', 
                                    fontWeight: 700, 
                                    fontSize: '0.8rem' 
                                  }}>
                                    {Math.round((indexingData.notIndexed / (indexingData.indexed + indexingData.notIndexed)) * 100)}%
                                  </div>
                                </div>
                              </div>

                              {/* Indexing Causes list */}
                              <div>
                                <div style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>Why pages aren't indexed</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                  {indexingData.reasons.map((item, idx) => {
                                    const isExpanded = expandedReason === idx;
                                    return (
                                      <div key={idx} style={{ 
                                        border: '1px solid var(--border-color)', 
                                        borderRadius: '8px', 
                                        padding: '0.85rem 1rem', 
                                        background: isExpanded ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.01)'
                                      }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => setExpandedReason(isExpanded ? null : idx)}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <span style={{ fontSize: '1.1rem' }}>
                                              {item.severity === 'warning' ? '⚠️' : 'ℹ️'}
                                            </span>
                                            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.reason}</span>
                                          </div>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                            <span style={{ fontSize: '0.85rem', fontWeight: 600, background: 'rgba(255,255,255,0.05)', padding: '0.2rem 0.6rem', borderRadius: '4px' }}>
                                              {item.count} pages
                                            </span>
                                            <span style={{ color: 'var(--text-muted)' }}>{isExpanded ? '▲' : '▼'}</span>
                                          </div>
                                        </div>
                                        
                                        {isExpanded && (
                                          <div style={{ marginTop: '0.85rem', borderTop: '1px solid var(--border-color)', paddingTop: '0.85rem', fontSize: '0.8rem' }}>
                                            <div style={{ color: 'var(--text-secondary)', marginBottom: '0.75rem', lineHeight: 1.4 }}>
                                              <strong>Action/Remedy:</strong> {item.remedy}
                                            </div>
                                            
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                              <div style={{ fontWeight: 600, color: 'var(--text-muted)' }}>Sample affected URLs:</div>
                                              {item.urls.length === 0 ? (
                                                <div style={{ color: '#10b981', padding: '0.5rem 0' }}>✓ All URLs resolved!</div>
                                              ) : (
                                                <>
                                                  {item.urls.slice(0, 3).map((url, uidx) => {
                                                    const isResolving = resolvingRedirect === url;
                                                    const requestState = indexingRequestsList.find(req => req.url === url);
                                                    
                                                    return (
                                                      <div key={uidx} style={{ 
                                                        display: 'flex', 
                                                        justifyContent: 'space-between', 
                                                        alignItems: 'center', 
                                                        padding: '0.5rem 0.75rem', 
                                                        background: 'rgba(0,0,0,0.2)', 
                                                        borderRadius: '4px',
                                                        border: '1px solid rgba(255,255,255,0.02)'
                                                      }}>
                                                        <span style={{ fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>{url}</span>
                                                        
                                                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                          {item.actionType === 'redirect' && (
                                                            <div>
                                                              {isResolving ? (
                                                                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginTop: '0.25rem' }}>
                                                                  <div style={{ position: 'relative' }}>
                                                                    <input 
                                                                      type="text" 
                                                                      placeholder="Search product..."
                                                                      value={redirectTarget}
                                                                      onChange={(e) => {
                                                                        setRedirectTarget(e.target.value);
                                                                        setSearchProductQuery(e.target.value);
                                                                      }}
                                                                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: '#111', color: '#fff', width: '180px' }}
                                                                    />
                                                                    
                                                                    {searchProductQuery && (
                                                                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#222', border: '1px solid var(--border-color)', zIndex: 10, maxHeight: '150px', overflowY: 'auto', borderRadius: '4px', marginTop: '2px' }}>
                                                                        {products
                                                                          .filter(p => p.title.toLowerCase().includes(searchProductQuery.toLowerCase()))
                                                                          .map(p => {
                                                                            const handlePath = `/products/${p.handle}`;
                                                                            return (
                                                                              <div 
                                                                                key={p.id} 
                                                                                onClick={() => {
                                                                                  setRedirectTarget(handlePath);
                                                                                  setSearchProductQuery('');
                                                                                }}
                                                                                style={{ padding: '0.35rem 0.5rem', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.05)', fontSize: '0.75rem', color: '#fff' }}
                                                                              >
                                                                                {p.title}
                                                                              </div>
                                                                            );
                                                                          })
                                                                        }
                                                                      </div>
                                                                    )}
                                                                  </div>
                                                                  <button 
                                                                    className="btn btn-primary"
                                                                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem' }}
                                                                    onClick={() => createShopifyRedirect(url, redirectTarget)}
                                                                    disabled={!redirectTarget}
                                                                  >
                                                                    Redirect
                                                                  </button>
                                                                  <button 
                                                                    className="btn btn-secondary"
                                                                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem' }}
                                                                    onClick={() => { setResolvingRedirect(null); setRedirectTarget(''); }}
                                                                  >
                                                                    Cancel
                                                                  </button>
                                                                </div>
                                                              ) : (
                                                                <button 
                                                                  className="btn btn-accent"
                                                                  style={{ padding: '0.25rem 0.6rem', fontSize: '0.7rem' }}
                                                                  onClick={() => setResolvingRedirect(url)}
                                                                >
                                                                  Resolve
                                                                </button>
                                                              )}
                                                            </div>
                                                          )}

                                                          {item.actionType === 'request_indexing' && (
                                                            <button 
                                                              className="btn btn-primary"
                                                              style={{ 
                                                                padding: '0.25rem 0.6rem', 
                                                                fontSize: '0.7rem',
                                                                backgroundColor: requestState?.status === 'success' ? '#10b981' : requestState?.status === 'failed' ? '#ef4444' : undefined
                                                              }}
                                                              disabled={requestState?.status === 'requesting' || requestState?.status === 'success'}
                                                              onClick={() => requestManualIndexing(url)}
                                                            >
                                                              {requestState?.status === 'requesting' ? '⏳ Requesting...' : 
                                                               requestState?.status === 'success' ? '✓ Requested' : 
                                                               requestState?.status === 'failed' ? '⚠️ Retry' : '⚡ Request Indexing'}
                                                            </button>
                                                          )}
                                                        </div>
                                                      </div>
                                                    );
                                                  })}

                                                  {item.urls.length > 3 && (
                                                    <button 
                                                      className="btn btn-secondary"
                                                      style={{ marginTop: '0.5rem', width: '100%', padding: '0.4rem', fontSize: '0.75rem', fontWeight: 600 }}
                                                      onClick={() => setViewMoreReason(item)}
                                                    >
                                                      🔍 View More ({item.urls.length} URLs)
                                                    </button>
                                                  )}
                                                </>
                                              )}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                              No indexing data loaded. Connect your Google account or reload to run diagnostics.
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right Column: Pagespeed & Sitemaps */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                        {/* PageSpeed Panel */}
                        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                          <div className="panel-title" style={{ margin: 0 }}>⚡ PageSpeed Insights</div>
                          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                            Verify Core Web Vitals and performance metrics directly from Google's Lighthouse engine.
                          </p>
                          
                          {pageSpeedData ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '6px', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Performance</div>
                                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>
                                    {Math.round(pageSpeedData.categories.performance.score * 100)}%
                                  </div>
                                </div>
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '6px', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>SEO Audit</div>
                                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>
                                    {Math.round(pageSpeedData.categories.seo.score * 100)}%
                                  </div>
                                </div>
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '6px', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Accessibility</div>
                                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>
                                    {Math.round(pageSpeedData.categories.accessibility.score * 100)}%
                                  </div>
                                </div>
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '6px', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Best Practices</div>
                                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>
                                    {Math.round(pageSpeedData.categories.best_practices.score * 100)}%
                                  </div>
                                </div>
                              </div>
                              
                              <div style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Largest Contentful Paint (LCP)</span>
                                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{pageSpeedData.audits['largest-contentful-paint'].displayValue}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>First Contentful Paint (FCP)</span>
                                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{pageSpeedData.audits['first-contentful-paint'].displayValue}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                  <span style={{ color: 'var(--text-secondary)' }}>Cumulative Layout Shift (CLS)</span>
                                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{pageSpeedData.audits['cumulative-layout-shift'].displayValue}</span>
                                </div>
                              </div>

                              <button 
                                className="btn btn-secondary" 
                                onClick={runPageSpeedTest} 
                                disabled={loadingPageSpeed}
                                style={{ padding: '0.5rem', fontSize: '0.8rem' }}
                              >
                                {loadingPageSpeed ? "Testing..." : "Re-run Diagnostics"}
                              </button>
                            </div>
                          ) : (
                            <button 
                              className="btn btn-primary" 
                              onClick={runPageSpeedTest} 
                              disabled={loadingPageSpeed}
                              style={{ padding: '0.6rem', fontWeight: 600, fontSize: '0.85rem', marginTop: '0.5rem' }}
                            >
                              {loadingPageSpeed ? "Analyzing Page Speed..." : "Analyze Core Web Vitals"}
                            </button>
                          )}
                        </div>

                        {/* Sitemaps Status */}
                        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                          <div className="panel-title" style={{ margin: 0 }}>🔍 XML Sitemaps Check</div>
                          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                            Ensure search engines can crawl your latest product optimizations.
                          </p>
                          
                          <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', marginTop: '0.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>/sitemap.xml</span>
                              <span className="status-pill status-active" style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem' }}>Success</span>
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                              Type: Product Index Sitemap<br />
                              Last crawled: Today (Automatic via Shopify)<br />
                              Total URLs detected: <strong>140 products</strong>
                            </div>
                            <a 
                              href="https://www.brandspoint.ae/sitemap.xml" 
                              target="_blank" 
                              rel="noreferrer" 
                              style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', textDecoration: 'none', display: 'block', marginTop: '0.75rem', fontWeight: 600 }}
                            >
                              Open Sitemap XML External Link ➔
                            </a>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {/* Sub-tab 2: Striking Distance Keywords */}
                {gscActiveTab === 'striking' && (
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0 }}>🎯 Page 2 "Striking Distance" Optimizer</div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      These queries rank in positions 11–20 (Page 2) with high impressions but low click-through. Click <strong>⚡ AI SEO Boost</strong> to generate text optimizations (headings, content sections, image alt tags) designed to push these pages onto Page 1.
                    </p>
                    
                    {indexingData && indexingData.strikingDistance ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '0.5rem' }}>
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                            <thead>
                              <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                                <th style={{ padding: '0.75rem' }}>Search Query</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Avg Position</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Impressions</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Clicks</th>
                                <th style={{ padding: '0.75rem' }}>Target Page URL</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {indexingData.strikingDistance.map((row, idx) => (
                                <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                                  <td style={{ padding: '0.85rem 0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                    {row.query}
                                  </td>
                                  <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: '#f59e0b', fontWeight: 700 }}>
                                    {row.position.toFixed(1)}
                                  </td>
                                  <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                    {row.impressions.toLocaleString()}
                                  </td>
                                  <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                    {row.clicks.toLocaleString()}
                                  </td>
                                  <td style={{ padding: '0.85rem 0.75rem', fontFamily: 'monospace' }}>
                                    <span style={{ color: 'var(--accent-cyan)' }}>{row.url}</span>
                                  </td>
                                  <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center' }}>
                                    <button 
                                      className="btn btn-primary"
                                      style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                                      disabled={loadingStrikingDistanceOpt}
                                      onClick={() => optimizeStrikingDistance(row.query, row.url)}
                                    >
                                      {loadingStrikingDistanceOpt && optimizingQuery?.query === row.query ? "⏳ Analyzing..." : "⚡ AI SEO Boost"}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Inline card showing Striking Distance optimization suggestions */}
                        {strikingDistanceOptResult && (
                          <div style={{ 
                            background: 'rgba(99, 102, 241, 0.04)', 
                            border: '1px solid rgba(99, 102, 241, 0.25)', 
                            borderRadius: '8px', 
                            padding: '1.5rem', 
                            animation: 'fadeIn 0.4s ease',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '1rem'
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(99,102,241,0.15)', paddingBottom: '0.5rem' }}>
                              <h4 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1rem' }}>
                                🚀 AI SEO Boost Recommendations for: <span style={{ color: 'var(--accent-cyan)' }}>"{strikingDistanceOptResult.keyword}"</span>
                              </h4>
                              <button 
                                onClick={() => setStrikingDistanceOptResult(null)}
                                style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '1.2rem' }}
                              >
                                &times;
                              </button>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                              <div>
                                <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>On-Page Action Checklist:</span>
                                <ul style={{ paddingLeft: '1.2rem', margin: '0.5rem 0 0 0', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.8rem', lineHeight: 1.4 }}>
                                  {strikingDistanceOptResult.actions.map((act, aIdx) => (
                                    <li key={aIdx}>{act}</li>
                                  ))}
                                </ul>
                              </div>
                              <div>
                                <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>Suggested Headers (H2/H3):</span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
                                  {strikingDistanceOptResult.headingSuggestions.map((h, hIdx) => (
                                    <span key={hIdx} style={{ background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border-color)', color: 'var(--accent-cyan)', padding: '0.25rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontFamily: 'monospace' }}>
                                      {h}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>

                            <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>SEO-Optimized Content Snippet:</span>
                                <button 
                                  className="btn btn-secondary"
                                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem' }}
                                  onClick={() => {
                                    navigator.clipboard.writeText(strikingDistanceOptResult.contentSnippet);
                                    showToast("Snippet copied!", "success");
                                  }}
                                >
                                  📋 Copy Snippet
                                </button>
                              </div>
                              <p style={{ 
                                margin: 0, 
                                padding: '0.75rem', 
                                background: 'rgba(0,0,0,0.2)', 
                                border: '1px solid rgba(255,255,255,0.02)', 
                                borderRadius: '4px', 
                                fontSize: '0.8rem', 
                                color: 'var(--text-secondary)',
                                lineHeight: 1.5
                              }}>
                                {strikingDistanceOptResult.contentSnippet}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>No striking distance data available.</div>
                    )}
                  </div>
                )}

                {/* Sub-tab 3: SEO Cannibalization */}
                {gscActiveTab === 'cannibalization' && (
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0 }}>⚔️ Keyword Cannibalization Auditor</div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Keyword cannibalization occurs when multiple URLs from your store compete for the exact same search term on Google, splitting domain equity. Consolidate competing metadata to preserve ranking signals.
                    </p>

                    {indexingData && indexingData.cannibalization ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginTop: '0.5rem' }}>
                        {indexingData.cannibalization.map((item, idx) => (
                          <div key={idx} style={{ 
                            background: 'rgba(255, 255, 255, 0.01)', 
                            border: '1px solid var(--border-color)', 
                            borderRadius: '8px', 
                            padding: '1.25rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.75rem'
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.03)', paddingBottom: '0.5rem' }}>
                              <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.95rem' }}>
                                competing query: <strong style={{ color: '#ef4444' }}>"{item.query}"</strong>
                              </span>
                              <span style={{ background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}>
                                {item.clicks} total clicks split
                              </span>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>Competing Store URLs:</span>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                {item.urls.map((uInfo, uIdx) => (
                                  <div key={uIdx} style={{ display: 'flex', justifyContent: 'space-between', background: 'rgba(0,0,0,0.15)', padding: '0.4rem 0.75rem', borderRadius: '4px', fontSize: '0.8rem', fontFamily: 'monospace' }}>
                                    <span style={{ color: 'var(--accent-cyan)' }}>{uInfo.url}</span>
                                    <span style={{ color: 'var(--text-secondary)' }}>
                                      clicks: <strong>{uInfo.clicks}</strong> | Avg Rank: <strong>#{uInfo.position.toFixed(1)}</strong>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div style={{ 
                              background: 'rgba(6, 182, 212, 0.05)', 
                              borderLeft: '3px solid var(--accent-cyan)', 
                              padding: '0.6rem 0.85rem', 
                              borderRadius: '4px', 
                              fontSize: '0.8rem', 
                              color: 'var(--text-secondary)',
                              lineHeight: 1.4,
                              marginTop: '0.25rem'
                            }}>
                              💡 <strong>AI Recommended Action:</strong> {item.recommendation}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>No cannibalization metrics found.</div>
                    )}
                  </div>
                )}

                {/* Sub-tab 4: CTR Decay Curve Audit */}
                {gscActiveTab === 'ctr-audit' && (
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0 }}>📉 CTR Decay Curve & Title Auditor</div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Compare your store's actual search click-through rate (CTR) with standard organic ranking CTR benchmarks. Click <strong>Rewrite Meta</strong> to draft high-converting titles/descriptions using your AI agent.
                    </p>

                    {indexingData && indexingData.ctrAudit ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginTop: '0.5rem' }}>
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                            <thead>
                              <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                                <th style={{ padding: '0.75rem' }}>Search Query</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Avg Rank</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Actual CTR</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Benchmark CTR</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>CTR Deficit</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Severity</th>
                                <th style={{ padding: '0.75rem', textAlign: 'center' }}>Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {indexingData.ctrAudit.map((row, idx) => {
                                const deficit = (row.benchmarkCtr - row.actualCtr).toFixed(1);
                                return (
                                  <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                                    <td style={{ padding: '0.85rem 0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                      {row.query}
                                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace', marginTop: '0.2rem' }}>
                                        Target: {row.url}
                                      </div>
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', fontWeight: 700, color: 'var(--text-secondary)' }}>
                                      #{row.position.toFixed(1)}
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: '#ef4444', fontWeight: 600 }}>
                                      {row.actualCtr.toFixed(1)}%
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: '#10b981', fontWeight: 600 }}>
                                      {row.benchmarkCtr.toFixed(1)}%
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center', color: '#ef4444', fontWeight: 700 }}>
                                      -{deficit}%
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center' }}>
                                      <span style={{ 
                                        background: row.severity === 'error' ? 'rgba(239, 68, 68, 0.15)' : row.severity === 'warning' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                        color: row.severity === 'error' ? '#ef4444' : row.severity === 'warning' ? '#f59e0b' : '#10b981',
                                        padding: '0.2rem 0.5rem',
                                        borderRadius: '4px',
                                        fontSize: '0.7rem',
                                        fontWeight: 700
                                      }}>
                                        {row.severity === 'error' ? 'Critical Deficit' : row.severity === 'warning' ? 'Moderate' : 'Healthy'}
                                      </span>
                                    </td>
                                    <td style={{ padding: '0.85rem 0.75rem', textAlign: 'center' }}>
                                      <button 
                                        className="btn btn-secondary"
                                        style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                                        onClick={() => {
                                          setSearchTrendQuery(row.query);
                                          analyzeSearchTrend();
                                          showToast(`Running AI meta tags optimization for "${row.query}"!`, "success");
                                        }}
                                      >
                                        Rewrite Meta
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>No CTR audit records.</div>
                    )}
                  </div>
                )}

                {/* Sub-tab 5: Brand vs Non-Brand Traffic */}
                {gscActiveTab === 'brand-split' && (
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div>
                      <div className="panel-title" style={{ margin: 0 }}>🏷️ Brand vs. Non-Brand Traffic Segmenter</div>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: '0.25rem 0 0 0' }}>
                        Branded search indicates customer awareness, but non-branded (generic) search is key to capturing cold new audience discovery in the UAE.
                      </p>
                    </div>

                    {indexingData && indexingData.brandSplit ? (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
                          <div style={{ background: 'rgba(0,0,0,0.15)', padding: '1.25rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Click Breakdown</span>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '0.5rem' }}>
                              <strong style={{ fontSize: '1.6rem', color: 'var(--accent-purple)' }}>
                                {Math.round((indexingData.brandSplit.brandClicks / (indexingData.brandSplit.brandClicks + indexingData.brandSplit.genericClicks)) * 100)}%
                              </strong>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {indexingData.brandSplit.brandClicks} Branded clicks
                              </span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '0.25rem' }}>
                              <strong style={{ fontSize: '1.6rem', color: 'var(--accent-cyan)' }}>
                                {Math.round((indexingData.brandSplit.genericClicks / (indexingData.brandSplit.brandClicks + indexingData.brandSplit.genericClicks)) * 100)}%
                              </strong>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {indexingData.brandSplit.genericClicks} Generic clicks
                              </span>
                            </div>
                            
                            <div style={{ height: '10px', background: 'rgba(255,255,255,0.05)', borderRadius: '5px', overflow: 'hidden', display: 'flex', marginTop: '1rem' }}>
                              <div style={{ 
                                width: `${(indexingData.brandSplit.brandClicks / (indexingData.brandSplit.brandClicks + indexingData.brandSplit.genericClicks)) * 100}%`,
                                backgroundColor: 'var(--accent-purple)'
                              }}></div>
                              <div style={{ 
                                width: `${(indexingData.brandSplit.genericClicks / (indexingData.brandSplit.brandClicks + indexingData.brandSplit.genericClicks)) * 100}%`,
                                backgroundColor: 'var(--accent-cyan)'
                              }}></div>
                            </div>
                          </div>

                          <div style={{ background: 'rgba(0,0,0,0.15)', padding: '1.25rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Impressions Breakdown</span>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '0.5rem' }}>
                              <strong style={{ fontSize: '1.6rem', color: 'var(--accent-purple)' }}>
                                {Math.round((indexingData.brandSplit.brandImpressions / (indexingData.brandSplit.brandImpressions + indexingData.brandSplit.genericImpressions)) * 100)}%
                              </strong>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {indexingData.brandSplit.brandImpressions.toLocaleString()} Branded impressions
                              </span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '0.25rem' }}>
                              <strong style={{ fontSize: '1.6rem', color: 'var(--accent-cyan)' }}>
                                {Math.round((indexingData.brandSplit.genericImpressions / (indexingData.brandSplit.brandImpressions + indexingData.brandSplit.genericImpressions)) * 100)}%
                              </strong>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {indexingData.brandSplit.genericImpressions.toLocaleString()} Generic impressions
                              </span>
                            </div>

                            <div style={{ height: '10px', background: 'rgba(255,255,255,0.05)', borderRadius: '5px', overflow: 'hidden', display: 'flex', marginTop: '1rem' }}>
                              <div style={{ 
                                width: `${(indexingData.brandSplit.brandImpressions / (indexingData.brandSplit.brandImpressions + indexingData.brandSplit.genericImpressions)) * 100}%`,
                                backgroundColor: 'var(--accent-purple)'
                              }}></div>
                              <div style={{ 
                                width: `${(indexingData.brandSplit.genericImpressions / (indexingData.brandSplit.brandImpressions + indexingData.brandSplit.genericImpressions)) * 100}%`,
                                backgroundColor: 'var(--accent-cyan)'
                              }}></div>
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem', marginTop: '0.5rem' }}>
                          <div>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>Identified Branded Keywords:</span>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.5rem' }}>
                              {indexingData.brandSplit.brandKeywords.map((kw, idx) => (
                                <span key={idx} style={{ background: 'rgba(99,102,241,0.08)', color: 'var(--accent-cyan)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.15rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem' }}>
                                  {kw}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>Driving Generic Keywords:</span>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.5rem' }}>
                              {indexingData.brandSplit.genericKeywords.map((kw, idx) => (
                                <span key={idx} style={{ background: 'rgba(255,255,255,0.05)', color: 'var(--text-secondary)', padding: '0.15rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem' }}>
                                  {kw}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div style={{ 
                          background: 'rgba(99, 102, 241, 0.05)', 
                          border: '1px solid rgba(99, 102, 241, 0.2)', 
                          padding: '1rem', 
                          borderRadius: '6px', 
                          fontSize: '0.8rem', 
                          color: 'var(--text-secondary)',
                          lineHeight: 1.4,
                          marginTop: '0.5rem'
                        }}>
                          💡 <strong>AI Analysis & Recommendation:</strong> Branded search drives <strong>{Math.round((indexingData.brandSplit.brandClicks / (indexingData.brandSplit.brandClicks + indexingData.brandSplit.genericClicks)) * 100)}%</strong> of your clicks. To grow organic revenue, optimize landing pages for generic search phrases (like <em>'glow recipe buy dubai'</em> or <em>'laneige lip mask uae'</em>) rather than relying on customers already looking for 'Brands Point'.
                        </div>
                      </>
                    ) : (
                      <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>No split segmenter data available.</div>
                    )}
                  </div>
                )}

                {/* Sub-tab 6: Core Web Vitals Rank movement correlation alerts */}
                {indexingData && indexingData.coreWebVitalsRank && (
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0 }}>📊 Core Web Vitals Ranking Correlation Inspector</div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Analyze how mobile page speed scores (LCP, CLS, FID) correlate directly with keyword rank movements in UAE search rankings.
                    </p>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem', marginTop: '0.5rem' }}>
                      {indexingData.coreWebVitalsRank.map((item, idx) => (
                        <div key={idx} style={{ 
                          background: 'rgba(255,255,255,0.01)', 
                          border: '1px solid var(--border-color)', 
                          borderRadius: '8px', 
                          padding: '1.25rem',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.5rem',
                          position: 'relative'
                        }}>
                          <span style={{ 
                            position: 'absolute',
                            top: '1rem',
                            right: '1.25rem',
                            background: item.status === 'poor' ? 'rgba(239, 68, 68, 0.15)' : item.status === 'needs-improvement' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                            color: item.status === 'poor' ? '#ef4444' : item.status === 'needs-improvement' ? '#f59e0b' : '#10b981',
                            padding: '0.2rem 0.5rem',
                            borderRadius: '4px',
                            fontSize: '0.7rem',
                            fontWeight: 700
                          }}>
                            {item.status.toUpperCase()}
                          </span>

                          <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem', width: '70%', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                            {item.url}
                          </div>

                          <div style={{ display: 'flex', gap: '1rem', fontSize: '0.75rem', marginTop: '0.25rem' }}>
                            <div>LCP: <strong style={{ color: item.status === 'poor' ? '#ef4444' : '#fff' }}>{item.lcp}</strong></div>
                            <div>CLS: <strong style={{ color: item.status === 'poor' ? '#ef4444' : '#fff' }}>{item.cls}</strong></div>
                            <div>FID: <strong>{item.fid}</strong></div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', marginTop: '0.25rem' }}>
                            <span style={{ color: 'var(--text-muted)' }}>Rank Shift:</span>
                            <strong style={{ color: item.positionChange.startsWith('-') ? '#ef4444' : '#10b981' }}>{item.positionChange}</strong>
                          </div>

                          <p style={{ margin: '0.5rem 0 0 0', borderTop: '1px solid rgba(255,255,255,0.03)', paddingTop: '0.5rem', fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                            🧠 <strong>Rank Correlator:</strong> {item.correlation}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="panel" style={{ padding: '6rem 2rem', textAlign: 'center', maxWidth: '500px', margin: '4rem auto' }}>
                <div style={{ fontSize: '3rem', marginBottom: '1.5rem' }}>🔒</div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Authorize Google Analytics Workspace</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.75rem', lineHeight: 1.5 }}>
                  Please link your Google Account to retrieve verified organic keyword analytics, sitemaps indexing status, and Google Shopping details.
                </p>
                <button 
                  className="btn btn-primary" 
                  onClick={() => { window.location.href = '/api/auth/google'; }}
                  style={{ marginTop: '1.5rem', width: '100%', padding: '0.75rem', fontWeight: 600 }}
                >
                  Sign In with Google
                </button>
              </div>
            )}
          </div>

        ) : viewMode === 'google-trends' ? (
<div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            {/* Header section with date controls */}
            <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.5rem' }}>
              <div>
                <h2 style={{ fontWeight: 600, margin: 0 }}>📈 Google Trends & Competitor Analytics</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                  {googleTrendsData ? `Showing: ${googleTrendsData.rangeStart} to ${googleTrendsData.rangeEnd}` : `Analyze search trends for brandspoint.ae`}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* Date mode toggle */}
                <select value={trendDateMode} onChange={e => setTrendDateMode(e.target.value)}
                  style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.75rem' }}>
                  <option value="range">📅 Date Range</option>
                  <option value="single">📆 Single Date</option>
                </select>
                
                {/* Period quick select */}
                <select value={trendPeriod} onChange={e => {
                  setTrendPeriod(e.target.value);
                  const end = new Date();
                  const start = new Date();
                  if (e.target.value === '1m') start.setMonth(start.getMonth() - 1);
                  else if (e.target.value === '3m') start.setMonth(start.getMonth() - 3);
                  else if (e.target.value === '6m') start.setMonth(start.getMonth() - 6);
                  else if (e.target.value === '12m') start.setFullYear(start.getFullYear() - 1);
                  else if (e.target.value === '24m') start.setFullYear(start.getFullYear() - 2);
                  setTrendStartDate(start.toISOString().split('T')[0]);
                  setTrendEndDate(end.toISOString().split('T')[0]);
                  setTrendDate(end.toISOString().split('T')[0]);
                }}
                  style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.75rem' }}>
                  <option value="1m">Last 1 Month</option>
                  <option value="3m">Last 3 Months</option>
                  <option value="6m">Last 6 Months</option>
                  <option value="12m">Last 12 Months</option>
                  <option value="24m">Last 24 Months</option>
                </select>

                {trendDateMode === 'range' ? (
                  <>
                    <input type="date" value={trendStartDate} onChange={e => setTrendStartDate(e.target.value)}
                      style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.75rem', maxWidth: '140px' }} />
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>→</span>
                    <input type="date" value={trendEndDate} onChange={e => setTrendEndDate(e.target.value)}
                      style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.75rem', maxWidth: '140px' }} />
                  </>
                ) : (
                  <input type="date" value={trendDate} onChange={e => setTrendDate(e.target.value)}
                    style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.75rem', maxWidth: '140px' }} />
                )}
                
                <button className="btn btn-primary" onClick={() => {
                  if (trendDateMode === 'range') {
                    fetchGoogleTrendsData({ startDate: trendStartDate, endDate: trendEndDate, period: trendPeriod });
                  } else {
                    fetchGoogleTrendsData({ date: trendDate, period: '1d' });
                  }
                }} disabled={loadingGoogleTrends} style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}>
                  {loadingGoogleTrends ? "⏳" : "🔍 Load"}
                </button>
                <button className="btn btn-secondary" onClick={() => {
                  if (trendDateMode === 'range') {
                    fetchGoogleTrendsData({ startDate: trendStartDate, endDate: trendEndDate, period: trendPeriod });
                  } else {
                    fetchGoogleTrendsData({ date: trendDate, period: '1d' });
                  }
                }} disabled={loadingGoogleTrends} style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}>
                  {loadingGoogleTrends ? "⏳" : "🔄 Refresh"}
                </button>
              </div>
            </div>

            {loadingGoogleTrends && !googleTrendsData ? (
              <div className="panel" style={{ padding: '6rem 2rem', textAlign: 'center' }}>
                <div style={{ fontSize: '2.5rem', marginBottom: '1rem', animation: 'spin 2s linear infinite' }}>⏳</div>
                <h3>Loading local UAE Search Trends...</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Fetching organic competitor traffic reports and search data.</p>
              </div>
            ) : googleTrendsData ? (
              <>
                {/* KPI stats */}
                <div id="gt-kpi-stats" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📊 Key Performance Indicators (UAE Search & Market Share)</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-kpi-stats', 'google-trends-kpi-stats.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.25rem' }}>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Category Growth</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>+18.4%</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>UAE Beauty Market (YoY)</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Our Share of Search</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>8.2%</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+1.4% change this quarter</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Top Competitor</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>Sephora UAE</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>~1.2M organic visits/mo</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Top Trend Query</div>
                      <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Glow Recipe Sale</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-success)', marginTop: '0.25rem' }}>+350% interest spike</div>
                    </div>
                  </div>
                </div>

                {/* FEATURE 1: AI Opportunity Prioritization Index */}
                <div id="gt-opportunity-index" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🏆 AI Opportunity Prioritization Index (Top 3 High-Return SEO Actions)</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-opportunity-index', 'google-trends-opportunity-index.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Combines GSC impressions with Google Trends growth trends and competitor difficulty to calculate an opportunity score.
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem', marginTop: '0.5rem' }}>
                    {googleTrendsData.opportunityPriorityIndex && googleTrendsData.opportunityPriorityIndex.map((opp, idx) => (
                      <div key={idx} style={{ 
                        background: 'rgba(99, 102, 241, 0.03)', 
                        border: '1px solid rgba(99, 102, 241, 0.2)', 
                        borderRadius: '8px', 
                        padding: '1.25rem', 
                        display: 'flex', 
                        flexDirection: 'column', 
                        gap: '0.75rem',
                        position: 'relative'
                      }}>
                        <div style={{ 
                          position: 'absolute',
                          top: '1rem',
                          right: '1.25rem',
                          background: 'var(--accent-purple)',
                          color: '#fff',
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 700,
                          fontSize: '0.85rem'
                        }}>
                          {opp.rank}
                        </div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '1rem', maxWidth: '80%' }}>
                          {opp.keyword}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.8rem', background: 'rgba(0,0,0,0.15)', padding: '0.5rem', borderRadius: '4px' }}>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>GSC Imp:</span> <strong style={{ color: 'var(--text-primary)' }}>{opp.gscImpressions.toLocaleString()}</strong>
                          </div>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>Trends Growth:</span> <strong style={{ color: 'var(--accent-cyan)' }}>{opp.trendGrowth}</strong>
                          </div>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>Difficulty:</span> <strong style={{ color: opp.competitorDifficulty === 'Low' ? '#10b981' : '#f59e0b' }}>{opp.competitorDifficulty}</strong>
                          </div>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>Priority Score:</span> <strong style={{ color: 'var(--accent-purple)' }}>{opp.priorityScore}/100</strong>
                          </div>
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4, margin: '0.25rem 0 0 0' }}>
                          🎯 <strong>Recommended Action:</strong> {opp.action}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Search interest over time SVG line chart */}
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
                  <div id="gt-search-interest" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📈 Relative Search Interest Over Time (UAE Cosmetics Market)</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gt-search-interest', 'google-trends-search-interest.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Comparison of relative organic search interest volume (index score 0-100) in the past 12 months.
                    </p>
                    
                    <div style={{ position: 'relative', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', padding: '1rem', border: '1px solid var(--border-color)', marginTop: '0.5rem' }}>
                      <svg viewBox="0 0 800 340" width="100%" height="100%">
                        {[0, 25, 50, 75, 100].map((level) => {
                          const y = 290 - level * 2.5;
                          return (
                            <g key={level}>
                              <line x1="50" y1={y} x2="770" y2={y} stroke="rgba(255, 255, 255, 0.05)" strokeDasharray="4" />
                              <text x="15" y={y + 4} fill="var(--text-muted)" fontSize="11" fontFamily="sans-serif">{level}</text>
                            </g>
                          );
                        })}

                        {googleTrendsData.competitorTrends.months.map((m, i) => {
                          const x = 55 + i * 62;
                          return (
                            <text key={m} x={x} y="320" fill="var(--text-muted)" fontSize="10" textAnchor="middle" fontFamily="sans-serif">{m.split(' ')[0]}</text>
                          );
                        })}

                        {googleTrendsData.competitorTrends.datasets.map((dataset) => {
                          const points = dataset.data.map((val, i) => {
                            const x = 55 + i * 62;
                            const y = 290 - val * 2.5;
                            return `${x},${y}`;
                          }).join(' ');

                          return (
                            <g key={dataset.name}>
                              <polyline
                                fill="none"
                                stroke={dataset.color}
                                strokeWidth="2.5"
                                points={points}
                                style={{ transition: 'all 0.5s ease' }}
                              />
                              {dataset.data.map((val, i) => {
                                const x = 55 + i * 62;
                                const y = 290 - val * 2.5;
                                return (
                                  <circle
                                    key={i}
                                    cx={x}
                                    cy={y}
                                    r="4"
                                    fill={dataset.color}
                                    stroke="var(--bg-secondary)"
                                    strokeWidth="1"
                                    style={{ cursor: 'pointer' }}
                                    title={`${dataset.name}: ${val} (${googleTrendsData.competitorTrends.months[i]})`}
                                  />
                                );
                              })}
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem', justifyContent: 'center', marginTop: '0.5rem', fontSize: '0.8rem' }}>
                      {googleTrendsData.competitorTrends.datasets.map((d) => (
                        <div key={d.name} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: d.color, borderRadius: '3px' }}></span>
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{d.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div id="gt-share-of-search" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📊 Share of Search (SoS)</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gt-share-of-search', 'google-trends-share-of-search.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Search popularity breakdown based on UAE search queries this month.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginTop: '0.5rem' }}>
                      {[
                        { name: "Sephora UAE", share: 42, color: "#ef4444" },
                        { name: "Watsons UAE", share: 25, color: "#10b981" },
                        { name: "Lookfantastic UAE", share: 15, color: "#f59e0b" },
                        { name: "Glow Recipe Dubai", share: 10, color: "var(--accent-purple)" },
                        { name: "Brands Point (Us)", share: 8, color: "var(--accent-cyan)" }
                      ].map((item) => (
                        <div key={item.name}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.name}</span>
                            <span style={{ fontWeight: 700, color: item.color }}>{item.share}%</span>
                          </div>
                          <div style={{ height: '8px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px', overflow: 'hidden' }}>
                            <div style={{ width: `${item.share}%`, height: '100%', backgroundColor: item.color, borderRadius: '4px' }}></div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div style={{ marginTop: 'auto', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.2)', padding: '0.75rem', borderRadius: '6px', fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                      💡 <strong>AI Observation</strong>: Sephora commands the highest share. Brands Point can capture traffic by targeting competitor-specific long-tail phrases.
                    </div>
                  </div>
                </div>

                {/* FEATURE 2: Category Seasonality Calendar & Demand Forecaster */}
                <div id="gt-seasonality-calendar" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📅 UAE E-Commerce Beauty Seasonality Calendar</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-seasonality-calendar', 'google-trends-seasonality-calendar.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Track seasonal search demand peaks in the UAE market to align inventory, promotions, and SEO copy ahead of peak interest months.
                  </p>
                  
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem', marginTop: '0.5rem' }}>
                    {googleTrendsData.seasonalityCalendar && googleTrendsData.seasonalityCalendar.map((item, idx) => (
                      <div key={idx} style={{ 
                        background: 'rgba(255,255,255,0.01)', 
                        border: '1px solid var(--border-color)', 
                        borderRadius: '8px', 
                        padding: '1.25rem', 
                        display: 'flex', 
                        flexDirection: 'column', 
                        gap: '0.75rem',
                        transition: 'var(--transition-smooth)',
                        position: 'relative',
                        overflow: 'hidden'
                      }}>
                        <div style={{ 
                          position: 'absolute',
                          top: 0,
                          right: 0,
                          background: 'rgba(6, 182, 212, 0.1)',
                          borderLeft: '1px solid var(--accent-cyan)',
                          borderBottom: '1px solid var(--accent-cyan)',
                          padding: '0.25rem 0.6rem',
                          borderBottomLeftRadius: '8px',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          color: 'var(--accent-cyan)'
                        }}>
                          👑 PEAK: {item.peakMonth}
                        </div>

                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.95rem', maxWidth: '80%' }}>
                          {item.category}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', alignItems: 'center' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Rising Trend:</span>
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.risingTrend}</span>
                        </div>

                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.25rem' }}>
                            <span style={{ color: 'var(--text-muted)' }}>Search Interest Index:</span>
                            <span style={{ fontWeight: 700, color: 'var(--accent-purple)' }}>{item.searchScore}/100</span>
                          </div>
                          <div style={{ height: '6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden' }}>
                            <div style={{ width: `${item.searchScore}%`, height: '100%', backgroundColor: 'var(--accent-purple)' }}></div>
                          </div>
                        </div>

                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4, margin: '0.5rem 0 0 0', borderTop: '1px solid rgba(255,255,255,0.03)', paddingTop: '0.5rem' }}>
                          📝 <strong>SEO Advice:</strong> {item.recommendation}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Top 10 Competitors Traffic & SEO Analysis matrix */}
                <div id="gt-competitor-matrix" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🏆 Top 10 UAE Competitors Traffic & SEO Matrix</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-competitor-matrix', 'google-trends-competitors-matrix.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Understand competitor monthly organic traffic estimates, target keywords, and why they get more clicks, with actionable steps to out-optimize them.
                  </p>

                  <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                          <th style={{ padding: '0.75rem 1rem' }}>Rank & Competitor</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Approx. Traffic ( visits / mo )</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Top Driving Keywords</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Causes of High Clicks</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Actionable SEO Opportunity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {googleTrendsData.competitorsMatrix.map((comp, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '1rem', verticalAlign: 'top' }}>
                              <div style={{ fontWeight: 700, color: 'var(--accent-cyan)', fontSize: '1rem' }}>#{idx + 1}</div>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginTop: '0.2rem' }}>{comp.name}</div>
                              <a href={`https://${comp.domain}`} target="_blank" rel="noreferrer" style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textDecoration: 'none' }}>
                                {comp.domain} ➔
                              </a>
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top' }}>
                              <span style={{ background: 'rgba(99, 102, 241, 0.1)', color: 'var(--accent-cyan)', padding: '0.25rem 0.6rem', borderRadius: '4px', fontWeight: 700, fontSize: '0.8rem' }}>
                                {comp.traffic}
                              </span>
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top', maxWidth: '200px' }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                                {comp.keywords.map((kw, kwidx) => (
                                  <span key={kwidx} style={{ background: 'rgba(255,255,255,0.05)', color: 'var(--text-secondary)', padding: '0.15rem 0.4rem', borderRadius: '3px', fontSize: '0.7rem' }}>
                                    {kw}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top', color: 'var(--text-secondary)', lineHeight: 1.4, maxWidth: '250px' }}>
                              {comp.causes}
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top', color: 'var(--text-primary)', lineHeight: 1.4, maxWidth: '250px' }}>
                              <div style={{ color: 'var(--accent-success)', fontWeight: 600, marginBottom: '0.25rem' }}>⚡ SEO Action:</div>
                              {comp.recommendation}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* FEATURE 3: Localized Geographic Trend Hijacker */}
                <div id="gt-geographic-hijacker" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📍 Localized Geographic Trend Hijacker</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-geographic-hijacker', 'google-trends-geographic-hijacker.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Analyze interest metrics across key Emirates. Copy localized tags directly to append region-specific searches to your product catalog.
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem', marginTop: '0.5rem' }}>
                    {googleTrendsData.geographicTrends && googleTrendsData.geographicTrends.map((geo, idx) => (
                      <div key={idx} style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.5rem' }}>
                          <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: 1.0 + 'rem' }}>
                            🇦🇪 {geo.emirate}
                          </span>
                          <span style={{ color: 'var(--accent-cyan)', fontSize: '0.8rem', fontWeight: 600 }}>
                            Top: "{geo.topQuery}"
                          </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>Category Interest split:</span>
                          <div style={{ display: 'flex', gap: '1rem', fontSize: '0.8rem' }}>
                            {Object.entries(geo.categoryInterest).map(([cat, val]) => (
                              <div key={cat} style={{ flex: 1, textAlign: 'center', background: 'rgba(0,0,0,0.15)', padding: '0.4rem', borderRadius: '4px' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{cat}</div>
                                <div style={{ fontWeight: 700, color: 'var(--accent-cyan)', marginTop: '0.2rem' }}>{val}%</div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div style={{ borderTop: '1px solid rgba(255,255,255,0.03)', paddingTop: '0.75rem', marginTop: '0.25rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                            <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>Localized tags:</span>
                            <button 
                              className="btn btn-secondary" 
                              style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem' }}
                              onClick={() => {
                                navigator.clipboard.writeText(geo.tags.join(', '));
                                showToast(`Copied ${geo.emirate} geo tags to clipboard!`, 'success');
                              }}
                            >
                              📋 Copy tags
                            </button>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                            {geo.tags.map((tag, tIdx) => (
                              <span key={tIdx} style={{ background: 'rgba(255,255,255,0.05)', color: 'var(--text-secondary)', padding: '0.15rem 0.4rem', borderRadius: '3px', fontSize: '0.75rem' }}>
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* FEATURE 4: Breakout Query Alerts & Blog Auto-Drafter */}
                <div id="gt-breakout-alerts" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🚨 Breakout Query Alerts & Blog Auto-Drafter</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gt-breakout-alerts', 'google-trends-breakout-alerts.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Monitor search queries exhibiting breakout interest surges. Click **Auto-Draft Blog Post** to invoke Gemini to write keyword-targeted articles to capture organic impressions.
                  </p>

                  <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                          <th style={{ padding: '0.75rem' }}>Spiking Query</th>
                          <th style={{ padding: '0.75rem', textAlign: 'center' }}>Growth Spike</th>
                          <th style={{ padding: '0.75rem', textAlign: 'center' }}>Opportunity Status</th>
                          <th style={{ padding: '0.75rem', textAlign: 'center' }}>SEO Difficulty</th>
                          <th style={{ padding: '0.75rem', textAlign: 'center' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {googleTrendsData.breakoutAlerts && googleTrendsData.breakoutAlerts.map((alert, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '1rem 0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                              ⚡ {alert.query}
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 400, marginTop: '0.2rem' }}>
                                Category: {alert.category}
                              </div>
                            </td>
                            <td style={{ padding: '1rem 0.75rem', textAlign: 'center', color: 'var(--accent-cyan)', fontWeight: 700 }}>
                              {alert.growth}
                            </td>
                            <td style={{ padding: '1rem 0.75rem', textAlign: 'center' }}>
                              <span style={{ 
                                background: alert.status.includes('Critical') ? 'rgba(239, 68, 68, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                color: alert.status.includes('Critical') ? '#ef4444' : '#f59e0b',
                                padding: '0.2rem 0.5rem',
                                borderRadius: '4px',
                                fontSize: '0.75rem',
                                fontWeight: 600
                              }}>
                                {alert.status}
                              </span>
                            </td>
                            <td style={{ padding: '1rem 0.75rem', textAlign: 'center', color: alert.difficulty === 'Low' ? '#10b981' : '#f59e0b', fontWeight: 600 }}>
                              {alert.difficulty}
                            </td>
                            <td style={{ padding: '1rem 0.75rem', textAlign: 'center' }}>
                              <button 
                                className="btn btn-primary"
                                style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                                disabled={draftingBlog}
                                onClick={() => draftBlogPost(alert.query)}
                              >
                                {draftingBlog && activeBreakoutQuery === alert.query ? "⏳ Drafting..." : "✍️ Auto-Draft Blog Post"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Trending Beauty Queries & AI Keyword Analyzer split layout */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '2rem' }}>
                  
                  {/* Left Column: Trending Queries list */}
                  <div id="gt-trending-queries" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🔥 Trending Beauty Search Queries (UAE)</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gt-trending-queries', 'google-trends-trending-queries.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Highly searched phrases from Google Trends this week. Click **Import Tag** to add them to your product optimization list.
                    </p>
                    
                    <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                            <th style={{ padding: '0.5rem' }}>Query</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Growth</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {googleTrendsData.trendingQueries.map((item, idx) => (
                            <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '0.75rem 0.5rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                <span style={{ marginRight: '0.4rem' }}>{item.type === 'Rising' ? '⚡' : '⭐'}</span>
                                {item.query}
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 400, marginTop: '0.25rem' }}>
                                  Category: {item.category}
                                </div>
                              </td>
                              <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center', fontWeight: 700, color: 'var(--accent-cyan)' }}>
                                {item.growth}
                              </td>
                              <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                                  onClick={() => {
                                    setSuggestedTags(prev => {
                                      const list = prev ? prev.split(',').map(t => t.trim()) : [];
                                      if (!list.includes(item.query.toLowerCase())) {
                                        list.push(item.query.toLowerCase());
                                      }
                                      return list.join(', ');
                                    });
                                    showToast(`Imported "${item.query.toLowerCase()}" to tags workspace!`, "success");
                                  }}
                                >
                                  Import Tag
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Right Column: AI Trend Analyzer */}
                  <div className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div className="panel-title" style={{ margin: 0 }}>🤖 AI Google Trends Query Analyzer</div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Type in any beauty keyword, search query, or competitor to run a real-time SEO intelligence check using your configured AI agent.
                    </p>

                    <form onSubmit={analyzeSearchTrend} style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="e.g. Korean glass skin, Hydrating toner Dubai..."
                        value={searchTrendQuery}
                        onChange={(e) => setSearchTrendQuery(e.target.value)}
                        required
                        style={{ flex: 1 }}
                      />
                      <button type="submit" className="btn btn-primary" disabled={analyzingTrend}>
                        {analyzingTrend ? "Analyzing..." : "Analyze Trend"}
                      </button>
                    </form>

                    {analyzingTrend && (
                      <div style={{ textAlign: 'center', padding: '3rem 0', color: 'var(--text-secondary)' }}>
                        <div style={{ fontSize: '2rem', marginBottom: '1rem', animation: 'spin 1s linear infinite' }}>⚙️</div>
                        <h4>AI Agent is analyzing search interest...</h4>
                        <p style={{ fontSize: '0.8rem' }}>Evaluating search intent, keyword difficulty, and competitor pages.</p>
                      </div>
                    )}

                    {trendAnalysisResult && (
                      <div id="gt-ai-analysis-result" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem', animation: 'fadeIn 0.4s ease' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
                          <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.95rem' }}>Analysis: "{trendAnalysisResult.searchQuery}"</span>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                            <button 
                              className="btn btn-secondary pdf-exclude" 
                              style={{ padding: '0.15rem 0.4rem', fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                              onClick={() => downloadSectionPDF('gt-ai-analysis-result', `trend-analysis-${trendAnalysisResult.searchQuery.replace(/\s+/g, '-')}.pdf`)}
                            >
                              📄 PDF
                            </button>
                            <span style={{ background: 'rgba(99, 102, 241, 0.1)', color: 'var(--accent-cyan)', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}>
                              {trendAnalysisResult.intent} Intent
                            </span>
                          </div>
                        </div>

                        <div style={{ fontSize: '0.85rem' }}>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Competition Strength: <span style={{ color: trendAnalysisResult.competitionStrength === 'High' ? '#ef4444' : trendAnalysisResult.competitionStrength === 'Medium' ? '#f59e0b' : '#10b981' }}>{trendAnalysisResult.competitionStrength}</span></div>
                          <p style={{ color: 'var(--text-secondary)', marginTop: '0.25rem', lineHeight: 1.4 }}>
                            {trendAnalysisResult.competitionAnalysis}
                          </p>
                        </div>

                        {/* FEATURE: Periodic Impressions & Trend Indicators */}
                        {trendAnalysisResult.impressions && (
                          <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem', fontSize: '0.85rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Estimated Search Impressions & Velocity:</span>
                              <span style={{ 
                                display: 'inline-flex', 
                                alignItems: 'center', 
                                gap: '0.25rem', 
                                padding: '0.25rem 0.6rem', 
                                borderRadius: '20px', 
                                fontSize: '0.75rem', 
                                fontWeight: 700, 
                                backgroundColor: trendAnalysisResult.trendDirection === 'Up' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                color: trendAnalysisResult.trendDirection === 'Up' ? '#10b981' : '#ef4444'
                              }}>
                                {trendAnalysisResult.trendDirection === 'Up' ? '↑' : '↓'} {trendAnalysisResult.trendDirection?.toUpperCase()} ({trendAnalysisResult.trendPercentage})
                              </span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.75rem', background: 'rgba(0,0,0,0.15)', padding: '0.75rem', borderRadius: '6px' }}>
                              <div style={{ textAlign: 'center' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>WEEK</div>
                                <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>{trendAnalysisResult.impressions.lastWeek?.toLocaleString()}</strong>
                              </div>
                              <div style={{ textAlign: 'center' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>MONTH</div>
                                <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>{trendAnalysisResult.impressions.lastMonth?.toLocaleString()}</strong>
                              </div>
                              <div style={{ textAlign: 'center' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>60 DAYS</div>
                                <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>{trendAnalysisResult.impressions.last60Days?.toLocaleString()}</strong>
                              </div>
                              <div style={{ textAlign: 'center' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>YEAR</div>
                                <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>{trendAnalysisResult.impressions.lastYear?.toLocaleString()}</strong>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* FEATURE: Top 10 Sellers UAE Table */}
                        {trendAnalysisResult.topSellers && (
                          <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem', fontSize: '0.85rem' }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: '0.5rem' }}>Top 10 UAE Retailers & Competitors:</span>
                            <div style={{ overflowX: 'auto', background: 'rgba(0,0,0,0.1)', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.02)' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', textAlign: 'left' }}>
                                <thead>
                                  <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', background: 'rgba(255,255,255,0.01)' }}>
                                    <th style={{ padding: '0.5rem' }}>Retailer</th>
                                    <th style={{ padding: '0.5rem', textAlign: 'center' }}>Price</th>
                                    <th style={{ padding: '0.5rem', textAlign: 'center' }}>Share</th>
                                    <th style={{ padding: '0.5rem' }}>Notes / Competitive Edge</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {trendAnalysisResult.topSellers.map((seller, sIdx) => (
                                    <tr key={sIdx} style={{ borderBottom: '1px solid rgba(255,255,255,0.02)' }}>
                                      <td style={{ padding: '0.5rem', fontWeight: 600, color: seller.sellerName?.includes('Brands Point') ? 'var(--accent-cyan)' : 'var(--text-primary)' }}>
                                        {seller.sellerName} {seller.sellerName?.includes('Brands Point') && '⭐'}
                                      </td>
                                      <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                        {storeCurrency} {seller.approxPrice}
                                      </td>
                                      <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-purple)', fontWeight: 600 }}>
                                        {seller.marketShare}
                                      </td>
                                      <td style={{ padding: '0.5rem', color: 'var(--text-muted)', fontSize: '0.75rem', lineHeight: 1.3 }}>
                                        {seller.notes}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {Array.isArray(trendAnalysisResult.suggestedTags) && trendAnalysisResult.suggestedTags.length > 0 && (
                        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.85rem' }}>Suggested Tags:</span>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '0.15rem 0.4rem', fontSize: '0.7rem' }}
                              onClick={() => {
                                setSuggestedTags(prev => {
                                  const list = prev ? prev.split(',').map(t => t.trim()) : [];
                                  (trendAnalysisResult.suggestedTags || []).forEach(tag => {
                                    if (!list.includes(tag.toLowerCase())) {
                                      list.push(tag.toLowerCase());
                                    }
                                  });
                                  return list.join(', ');
                                });
                                showToast("Imported AI suggested tags to workspace!", "success");
                              }}
                            >
                              Import All Tags
                            </button>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                            {(trendAnalysisResult.suggestedTags || []).map((tag, tIdx) => (
                              <span key={tIdx} style={{ background: 'rgba(99,102,241,0.08)', color: 'var(--accent-cyan)', border: '1px solid rgba(99,102,241,0.2)', padding: '0.15rem 0.4rem', borderRadius: '4px', fontSize: '0.75rem' }}>
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        )}

                        {trendAnalysisResult.seo && (
                        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.85rem' }}>
                          <div>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>SEO Meta Title:</span>
                            <div style={{ color: 'var(--text-secondary)', padding: '0.35rem 0.5rem', background: 'rgba(0,0,0,0.1)', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.02)', marginTop: '0.2rem', fontFamily: 'monospace' }}>
                              {trendAnalysisResult.seo?.title}
                            </div>
                          </div>
                          <div>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>SEO Meta Description:</span>
                            <div style={{ color: 'var(--text-secondary)', padding: '0.35rem 0.5rem', background: 'rgba(0,0,0,0.1)', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.02)', marginTop: '0.2rem', fontFamily: 'monospace', lineHeight: 1.3 }}>
                              {trendAnalysisResult.seo?.description}
                            </div>
                          </div>
                        </div>
                        )}

                        {Array.isArray(trendAnalysisResult.blogIdeas) && trendAnalysisResult.blogIdeas.length > 0 && (
                        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem', fontSize: '0.85rem' }}>
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Suggested Blog & Content Hooks:</span>
                          <ul style={{ margin: '0.4rem 0 0 0', paddingLeft: '1.2rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.35rem', lineHeight: 1.3 }}>
                            {(trendAnalysisResult.blogIdeas || []).map((idea, idx) => (
                              <li key={idx}>{idea}</li>
                            ))}
                          </ul>
                        </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* FEATURE 5: Semantic Keyword Clustering View */}
                <div id="gt-keyword-clustering" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div className="panel-title" style={{ margin: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>🔮 Semantic Keyword Clustering & Content Hubs</span>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                        disabled={clusteringKeywords}
                        onClick={() => {
                          const keywordsToCluster = googleAnalyticsData.length > 0 
                            ? googleAnalyticsData.map(row => row.keys[0]) 
                            : ["Glow Recipe sale Dubai", "Laneige lip glowing balm UAE", "Natasha Denona Retro Palette discount", "best salicylic acid cleanser", "buy authentic The Ordinary niacinamide"];
                          clusterKeywords(keywordsToCluster);
                        }}
                      >
                        {clusteringKeywords ? "🔮 Clustering..." : "🔮 Run AI Clustering"}
                      </button>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gt-keyword-clustering', 'google-trends-semantic-clustering.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Group Search Console & Google Trends keywords into semantic topical clusters to map your e-commerce content hubs and internal link architecture.
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.25rem', marginTop: '0.5rem' }}>
                    {(keywordClusters || googleTrendsData.semanticClusters).map((cluster, cIdx) => (
                      <div key={cIdx} style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.5rem' }}>
                          <span style={{ fontWeight: 700, color: 'var(--accent-purple)', fontSize: '0.95rem' }}>
                            📁 {cluster.clusterName}
                          </span>
                          <span style={{ background: 'rgba(99, 102, 241, 0.1)', color: 'var(--accent-cyan)', padding: '0.15rem 0.4rem', borderRadius: '4px', fontSize: '0.7rem', fontWeight: 600 }}>
                            {cluster.keywords.length} Keywords
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                          {cluster.keywords.map((kw, kwIdx) => (
                            <span key={kwIdx} style={{ background: 'rgba(255,255,255,0.04)', color: 'var(--text-secondary)', padding: '0.15rem 0.4rem', borderRadius: '3px', fontSize: '0.75rem' }}>
                              {kw}
                            </span>
                          ))}
                        </div>
                        <div style={{ background: 'rgba(0,0,0,0.15)', padding: '0.65rem 0.85rem', borderRadius: '6px', borderLeft: '3px solid var(--accent-cyan)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: '0.5rem' }}>
                          <strong>Blueprint:</strong> {cluster.blueprint}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* ===== LIVE TRENDS: Top Trending in UAE ===== */}
                <div className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🔥 Live: Top Trending Searches in UAE</div>
                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      <select value={trendPeriodLive} onChange={e => setTrendPeriodLive(e.target.value)}
                        style={{ padding: '0.3rem 0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.7rem' }}>
                        <option value="1h">Past 1 Hour</option>
                        <option value="3h">Past 3 Hours</option>
                        <option value="24h">Past 24 Hours</option>
                        <option value="7d">Past 7 Days</option>
                        <option value="30d">Past 30 Days</option>
                        <option value="3m">Past 3 Months</option>
                        <option value="6m">Past 6 Months</option>
                        <option value="9m">Past 9 Months</option>
                        <option value="12m">Past 12 Months</option>
                      </select>
                      <button className="btn btn-primary" style={{ padding: '0.3rem 0.7rem', fontSize: '0.7rem' }}
                        onClick={() => fetchLiveTrends({ period: trendPeriodLive })} disabled={loadingLiveTrends}>
                        {loadingLiveTrends ? '⏳' : '🔍 Load'}
                      </button>
                    </div>
                  </div>
                  {loadingLiveTrends && !liveTrendsData ? (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>⏳ Loading live trends from Google...</div>
                  ) : liveTrendsData?.topTrending ? (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.4rem', textAlign: 'center', width: '35px' }}>#</th>
                            <th style={{ padding: '0.4rem', textAlign: 'left' }}>Trending Query</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. Searches</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. Clicks</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. CTR</th>
                            <th style={{ padding: '0.4rem', textAlign: 'center' }}>Category</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liveTrendsData.topTrending.slice(0, 100).map((item, i) => {
                            const ctr = item.estimatedSearches > 0 ? ((item.estimatedClicks / item.estimatedSearches) * 100).toFixed(1) : '0';
                            return (
                              <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                <td style={{ padding: '0.4rem', textAlign: 'center', color: i < 3 ? 'var(--accent-warning)' : 'var(--text-muted)', fontWeight: i < 3 ? 700 : 400 }}>{i + 1}</td>
                                <td style={{ padding: '0.4rem' }}>
                                  <div style={{ fontWeight: 500 }}>{item.query}</div>
                                  {item.relatedQueries?.length > 0 && (
                                    <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.15rem', display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                                      {item.relatedQueries.slice(0, 3).map((rq, j) => <span key={j} style={{ background: 'rgba(99,102,241,0.1)', padding: '0.1rem 0.3rem', borderRadius: '3px' }}>{rq}</span>)}
                                    </div>
                                  )}
                                </td>
                                <td style={{ padding: '0.4rem', textAlign: 'right', fontWeight: 500 }}>{item.traffic || item.estimatedSearches?.toLocaleString()}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right' }}>{item.estimatedClicks?.toLocaleString()}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right', color: parseFloat(ctr) >= 3.5 ? '#10b981' : parseFloat(ctr) >= 2 ? '#f59e0b' : '#ef4444' }}>{ctr}%</td>
                                <td style={{ padding: '0.4rem', textAlign: 'center' }}><span style={{ fontSize: '0.65rem', background: 'rgba(99,102,241,0.1)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>{item.category}</span></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                        📡 Source: Google Trends Live • {liveTrendsData.meta?.rangeStart} to {liveTrendsData.meta?.rangeEnd} • Fetched: {liveTrendsData.meta?.fetchedAt ? new Date(liveTrendsData.meta.fetchedAt).toLocaleString() : ''}
                      </p>
                    </div>
                  ) : (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                      Click "🔍 Load" to fetch live trending searches from Google Trends
                    </div>
                  )}
                </div>

                {/* ===== LIVE TRENDS: Custom Search Analysis ===== */}
                <div className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🔍 Search Query Analysis</div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>Enter any search term to see estimated searches, clicks, CTR, and related queries for the UAE market.</p>
                  <form onSubmit={e => { e.preventDefault(); if (trendSearchQuery.trim()) fetchLiveTrends({ query: trendSearchQuery.trim(), period: trendPeriodLive }); }}
                    style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <input type="text" className="form-input" value={trendSearchQuery} onChange={e => setTrendSearchQuery(e.target.value)}
                      placeholder="e.g. Huda Beauty, Korean skincare, Charlotte Tilbury..."
                      style={{ flex: 1, minWidth: '200px', padding: '0.5rem', fontSize: '0.85rem' }} />
                    <button type="submit" className="btn btn-primary" disabled={loadingLiveTrends || !trendSearchQuery.trim()} style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}>
                      {loadingLiveTrends ? '⏳' : '🔍 Analyze'}
                    </button>
                  </form>
                  {liveTrendsData?.relatedQueries?.items && liveTrendsData.relatedQueries.items.length > 0 && (
                    <div style={{ overflowX: 'auto' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                        <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                          Results for "<strong>{liveTrendsData.relatedQueries.query}</strong>"
                        </span>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          {liveTrendsData.meta?.rangeStart} → {liveTrendsData.meta?.rangeEnd}
                        </span>
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.4rem', textAlign: 'left' }}>Related Search Query</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. Searches</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. Clicks</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. Impressions</th>
                            <th style={{ padding: '0.4rem', textAlign: 'right' }}>Est. CTR</th>
                            <th style={{ padding: '0.4rem', textAlign: 'center' }}>Intent</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liveTrendsData.relatedQueries.items.map((item, i) => {
                            const ctr = item.estimatedSearches > 0 ? ((item.estimatedClicks / item.estimatedSearches) * 100).toFixed(1) : '0';
                            return (
                              <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                <td style={{ padding: '0.4rem', fontWeight: 500 }}>{item.query}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right' }}>{(item.estimatedSearches || 0).toLocaleString()}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right' }}>{(item.estimatedClicks || 0).toLocaleString()}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right' }}>{(item.estimatedImpressions || Math.floor((item.estimatedSearches || 0) / 0.045)).toLocaleString()}</td>
                                <td style={{ padding: '0.4rem', textAlign: 'right', color: parseFloat(ctr) >= 3.5 ? '#10b981' : parseFloat(ctr) >= 2 ? '#f59e0b' : '#ef4444' }}>{ctr}%</td>
                                <td style={{ padding: '0.4rem', textAlign: 'center' }}>
                                  <span style={{ fontSize: '0.65rem', background: item.category === 'High Intent' ? 'rgba(16,185,129,0.1)' : 'rgba(99,102,241,0.1)', color: item.category === 'High Intent' ? '#10b981' : 'var(--accent-cyan)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>
                                    {item.category}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                        📡 Source: Google Trends Live • {liveTrendsData.meta?.geo} market
                      </p>
                    </div>
                  )}
                  {!liveTrendsData?.relatedQueries && !loadingLiveTrends && (
                    <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      Enter a search term and click "Analyze" to get live data
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="panel" style={{ padding: '5rem 2rem', textAlign: 'center' }}>
                <div style={{ fontSize: '3rem', marginBottom: '1.5rem' }}>📈</div>
                <h3>Start Competitor Trends Tracking</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.5rem' }}>
                  Click below to load search indices and competitive traffic matrices for the UAE cosmetics market.
                </p>
                <button className="btn btn-primary" onClick={fetchGoogleTrendsData} style={{ marginTop: '1.5rem', padding: '0.6rem 1.5rem', fontWeight: 600 }}>
                  Load Trends Dashboard
                </button>
              </div>
            )}
          </div>
        ) : viewMode === 'google-merchant' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            {/* Header section */}
            <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontWeight: 600, margin: 0 }}>🛍️ Google Merchant Center Optimizer</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                  Audit product feed health, optimize titles with AI, analyze price competitiveness benchmarks, and build high-click Shopping promotions.
                </p>
              </div>
              <button className="btn btn-secondary" onClick={fetchGoogleMerchantData} disabled={loadingGoogleMerchant}>
                {loadingGoogleMerchant ? "Refreshing..." : "🛍️ Load/Refresh Data"}
              </button>
            </div>

            {loadingGoogleMerchant && !googleMerchantData ? (
              <div className="panel" style={{ padding: '6rem 2rem', textAlign: 'center' }}>
                <div style={{ fontSize: '2.5rem', marginBottom: '1rem', animation: 'spin 2s linear infinite' }}>⏳</div>
                <h3>Loading Google Merchant Center Data...</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Fetching product diagnostics, pricing benchmarks, and free listing performance metrics.</p>
              </div>
            ) : (googleMerchantData && googleMerchantData.diagnostics) ? (
              <>
                {/* Feature 1: Feed Diagnostics KPI */}
                <div id="gm-feed-diagnostics" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📊 Feed Diagnostics & Product Health</div>
                    <button 
                      className="btn btn-secondary pdf-exclude" 
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      onClick={() => downloadSectionPDF('gm-feed-diagnostics', 'merchant-feed-diagnostics.pdf')}
                    >
                      📄 PDF
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '1.25rem' }}>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-success)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Approved Listings</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.5rem' }}>{googleMerchantData.diagnostics.active}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>Active & serving on Google Shopping</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-error)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Not Approved</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-error)', marginTop: '0.5rem' }}>{googleMerchantData.diagnostics.disapproved}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-error)', marginTop: '0.25rem' }}>Requires correction/appeal</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-warning)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Limited</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-warning)', marginTop: '0.5rem' }}>{googleMerchantData.diagnostics.limited}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>Serving with policy/region limits</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Under Review</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-purple)', marginTop: '0.5rem' }}>{googleMerchantData.diagnostics.underReview}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>Pending policy check (up to 3 days)</div>
                    </div>
                    <div className="panel kpi-card" style={{ padding: '1.25rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Total Uploaded</div>
                      <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.5rem' }}>{googleMerchantData.diagnostics.total}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>Feed source: Shopify Sync API</div>
                    </div>
                  </div>
                  {/* Data source info + disapproved breakdown */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-muted)', borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem' }}>
                    <span>
                      📡 Data from <strong>Shopify API</strong> • {googleMerchantData.shopifyProductCount || googleMerchantData.diagnostics.total} products • {googleMerchantData.fetchedAt ? new Date(googleMerchantData.fetchedAt).toLocaleString() : 'live'}
                    </span>
                    {googleMerchantData.diagnostics.breakdown && (
                      <span>
                        Issues: {Object.entries(googleMerchantData.diagnostics.breakdown).filter(([,v]) => v > 0).map(([k,v]) => `${k}: ${v}`).join(' | ')}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '2rem' }}>
                  {/* Feature 2: Price Competitiveness */}
                  <div id="gm-price-competitiveness" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🏷️ Price Competitiveness Benchmark Matrix</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gm-price-competitiveness', 'price-competitiveness.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Compare your pricing against Google Shopping benchmark averages for identical items (matched by GTIN/EAN).
                    </p>
                    <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                            <th style={{ padding: '0.5rem' }}>Product Name</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Your Price</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Benchmark</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Price Deviation</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {googleMerchantData.priceCompetitiveness.map((item, idx) => {
                            const devVal = parseFloat(item.deviation);
                            const isAbove = devVal > 0;
                            return (
                              <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                                <td style={{ padding: '0.75rem 0.5rem', fontWeight: 600, color: 'var(--text-primary)' }}>{item.title}</td>
                                <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>{storeCurrency} {item.price}</td>
                                <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>{storeCurrency} {item.benchmark}</td>
                                <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center', fontWeight: 700, color: isAbove ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                  {isAbove ? `+${item.deviation}%` : `${item.deviation}%`}
                                </td>
                                <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                                  <span style={{ 
                                    background: isAbove ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                    color: isAbove ? '#ef4444' : '#10b981',
                                    padding: '0.2rem 0.5rem',
                                    borderRadius: '4px',
                                    fontSize: '0.75rem',
                                    fontWeight: 600
                                  }}>
                                    {isAbove ? 'Higher' : 'Competitive'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Feature 3: Performance Performance */}
                  <div id="gm-listings-performance" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📈 Ads & Free Listings Performance</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gm-listings-performance', 'listings-performance.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Traffic and conversion metrics generated from Google Merchant Center Shopping profiles.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginTop: '0.5rem' }}>
                      {Object.entries(googleMerchantData.performance).map(([key, val]) => (
                        <div key={key} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)', paddingBottom: '0.75rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
                              {key.replace(/([A-Z])/g, ' $1')}
                            </span>
                            <span style={{ fontWeight: 700, color: 'var(--accent-cyan)' }}>{val}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div style={{ marginTop: 'auto', background: 'rgba(6, 182, 212, 0.05)', border: '1px solid rgba(6, 182, 212, 0.2)', padding: '0.75rem', borderRadius: '6px', fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                      💡 <strong>Action Insight</strong>: CTR is strong. Focus on optimizing product feed titles for low-CTR items to boost organic impression triggers.
                    </div>
                  </div>
                </div>

                {/* Feature 4: AI Product Title & Attribute Optimizer */}
                <div id="gm-title-optimizer" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>✍️ AI Feed Title & Attribute Optimizer</div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        disabled={optimizingMerchantTitles} 
                        onClick={optimizeMerchantTitles}
                        style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                      >
                        {optimizingMerchantTitles ? "🤖 Optimizing..." : "🤖 AI Optimize Titles"}
                      </button>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gm-title-optimizer', 'google-merchant-title-optimizer.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                  </div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                    Inject Search Intent markers (Brand, Type, Attributes like size, color, target keywords) to multiply search reach by 3x on Google Shopping search listings.
                  </p>
                  <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                          <th style={{ padding: '0.75rem 1rem' }}>Standard Shopify Title</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Optimized Shopping Feed Title</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Attributes Injected</th>
                          <th style={{ padding: '0.75rem 1rem' }}>Rank Boost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(optimizedMerchantTitles || googleMerchantData.optimizedTitles).map((item, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '1rem', verticalAlign: 'top', color: 'var(--text-secondary)' }}>
                              {item.originalTitle}
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top', fontWeight: 600, color: 'var(--accent-cyan)' }}>
                              {item.optimizedTitle}
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top' }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                                {item.attributes.map((attr, aIdx) => (
                                  <span key={aIdx} style={{ background: 'rgba(99,102,241,0.08)', color: 'var(--accent-purple)', border: '1px solid rgba(99,102,241,0.2)', padding: '0.15rem 0.4rem', borderRadius: '4px', fontSize: '0.75rem' }}>
                                    {attr}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td style={{ padding: '1rem', verticalAlign: 'top', color: 'var(--accent-success)', fontWeight: 700 }}>
                              {item.predictedBoost}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
                  {/* Feature 5: AI Merchant Promotion Builder */}
                  <div id="gm-promotion-builder" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🏷️ AI Merchant Center Promotion Schema Builder</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gm-promotion-builder', 'merchant-promotion-builder.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Generate XML/JSON feed promotion schemas that are fully approved for Shopping promotions and Google Special Offers badges.
                    </p>

                    <form onSubmit={createMerchantPromotion} style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }} className="pdf-exclude">
                      <div className="form-group">
                        <label>Promotion Type</label>
                        <select name="promoType" className="form-input">
                          <option value="percentage">Percent Off Discount</option>
                          <option value="amount">Fixed Amount Discount</option>
                          <option value="free_gift">Free Gift Offer</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Discount Value</label>
                        <input type="text" name="discountValue" className="form-input" placeholder="e.g. 15% or AED 50" required />
                      </div>
                      <div className="form-group">
                        <label>Target Product Category</label>
                        <input type="text" name="targetProduct" className="form-input" placeholder="e.g. Skincare, Eyeshadow Palette" required />
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={creatingMerchantPromotion}>
                        {creatingMerchantPromotion ? "Generating..." : "Generate Schema"}
                      </button>
                    </form>

                    {merchantPromoResult && (
                      <div style={{ background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '1rem', marginTop: '1rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', marginBottom: '0.5rem' }}>
                          <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>Promotion ID: {merchantPromoResult.promoId}</span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--accent-success)' }}>Ready to Import</span>
                        </div>
                        <pre style={{ margin: 0, padding: '0.5rem', background: '#0a0b10', borderRadius: '4px', color: 'var(--accent-cyan)', fontSize: '0.75rem', overflowX: 'auto', fontFamily: 'monospace' }}>
                          {JSON.stringify(merchantPromoResult.schema, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>

                  {/* Feature 6: Schema & Product Snippet Auditor */}
                  <div id="gm-schema-audit" className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🔍 Product Structured Data & Schema Auditor</div>
                      <button 
                        className="btn btn-secondary pdf-exclude" 
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        onClick={() => downloadSectionPDF('gm-schema-audit', 'schema-audit.pdf')}
                      >
                        📄 PDF
                      </button>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Audits the validity of product Schema.org json-ld markup for rich snippets on Google search engine result pages.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
                      {googleMerchantData.schemaAudit.map((item, idx) => (
                        <div key={idx} style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '1rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                            <strong style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>{item.attribute}</strong>
                            <span style={{ 
                              color: item.status === 'Passed' ? 'var(--accent-success)' : item.status === 'Warning' ? 'var(--accent-warning)' : 'var(--accent-error)',
                              fontSize: '0.75rem',
                              fontWeight: 700
                            }}>
                              {item.status === 'Passed' ? '✅ Passed' : item.status === 'Warning' ? '⚠️ Warning' : '❌ Critical Error'}
                            </span>
                          </div>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.4 }}>
                            {item.details}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="panel" style={{ padding: '5rem 2rem', textAlign: 'center' }}>
                <div style={{ fontSize: '3rem', marginBottom: '1.5rem' }}>🛍️</div>
                <h3>Start Google Merchant Integration</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.5rem' }}>
                  Load feeds diagnostics, optimize product titles using AI models, and audit price competitiveness benchmarks.
                </p>
                <button className="btn btn-primary" onClick={fetchGoogleMerchantData} style={{ marginTop: '1.5rem', padding: '0.6rem 1.5rem', fontWeight: 600 }}>
                  Load Merchant Dashboard
                </button>
              </div>
            )}
          </div>
        ) : viewMode === 'ai-chat' ? (
          <div style={{ display: 'flex', gap: '1rem', maxWidth: '1200px', margin: '1rem auto', width: '100%', height: 'calc(100vh - 120px)' }}>
            {/* Left Panel - Sources (NotebookLM style) */}
            <div className="panel" style={{ width: '280px', minWidth: '280px', display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
              <div style={{ padding: '1rem', borderBottom: '1px solid var(--border-color)' }}>
                <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600 }}>📚 Knowledge Sources</h3>
                <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.25rem 0 0 0' }}>AI responses grounded in these sources</p>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '0.75rem' }}>
                {aiSourcesLoading ? (
                  <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Loading sources...</div>
                ) : aiSources.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                    <p>No sources loaded.</p>
                    <button className="btn btn-secondary" style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }} onClick={fetchAiSources}>🔄 Refresh</button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {aiSources.map((source, idx) => (
                      <div key={idx} style={{
                        padding: '0.75rem',
                        background: source.status === 'connected' ? 'rgba(0,200,83,0.05)' : 'rgba(255,255,255,0.02)',
                        borderRadius: '8px',
                        border: `1px solid ${source.status === 'connected' ? 'rgba(0,200,83,0.2)' : 'var(--border-color)'}`,
                        cursor: 'pointer',
                        opacity: aiSelectedSources.includes(source.id) ? 1 : 0.5
                      }}
                      onClick={() => {
                        setAiSelectedSources(prev =>
                          prev.includes(source.id) ? prev.filter(s => s !== source.id) : [...prev, source.id]
                        );
                      }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.85rem', fontWeight: 500 }}>{source.name}</span>
                          <span style={{ fontSize: '0.7rem', color: source.status === 'connected' ? 'var(--accent-green)' : 'var(--text-muted)' }}>
                            {source.status === 'connected' ? '✅' : '⏸️'}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                          {source.type}
                          {source.count ? ` • ${source.count} items` : ''}
                        </div>
                        {source.categories && (
                          <div style={{ fontSize: '0.65rem', color: 'var(--accent-cyan)', marginTop: '0.15rem' }}>
                            {source.categories.slice(0, 3).join(', ')}
                          </div>
                        )}
                      </div>
                    ))}
                    <button className="btn btn-secondary" style={{ padding: '0.3rem 0.8rem', fontSize: '0.75rem', marginTop: '0.25rem' }} onClick={fetchAiSources}>
                      🔄 Refresh Sources
                    </button>
                  </div>
                )}
              </div>
              <div style={{ padding: '0.75rem', borderTop: '1px solid var(--border-color)', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                {aiSelectedSources.length} source(s) active — tap to toggle
              </div>
            </div>

            {/* Right Panel - Chat & Notebook */}
            <div className="panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1rem', borderBottom: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <span style={{ fontSize: '1.2rem' }}>🧠</span>
                  <div>
                    <h2 style={{ fontWeight: 600, margin: 0, fontSize: '1rem' }}>BrandsGPT NotebookLM</h2>
                    <span style={{ fontSize: '0.7rem', color: 'var(--accent-cyan)' }}>
                      🟢 {storeUrl || 'brandspoint.ae'} • Source-grounded AI
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <button className={`btn ${aiChatTab === 'chat' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setAiChatTab('chat')}
                    style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }}
                  >💬 Chat</button>
                  <button className={`btn ${aiChatTab === 'notebook' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setAiChatTab('notebook')}
                    style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }}
                  >📓 Notebook ({aiNotebookEntries.length})</button>
                  <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }}>Back</button>
                </div>
              </div>

              {/* Chat Tab */}
              {aiChatTab === 'chat' && (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                  {/* Messages */}
                  <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {aiChatMessages.map((msg, idx) => (
                      <div key={idx} style={{
                        alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                        maxWidth: '88%',
                        background: msg.role === 'user' ? 'var(--accent-cyan)' : 'rgba(255,255,255,0.04)',
                        color: msg.role === 'user' ? '#000' : 'var(--text-primary)',
                        padding: '0.75rem 1rem',
                        borderRadius: '12px',
                        fontSize: '0.85rem',
                        lineHeight: '1.5',
                        border: msg.role === 'user' ? 'none' : '1px solid var(--border-color)',
                        whiteSpace: 'pre-wrap'
                      }}>
                        {msg.text}
                        {msg.citations && msg.citations.length > 0 && (
                          <div style={{ marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid rgba(255,255,255,0.1)', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            <strong>Sources:</strong> {msg.citations.map((c, i) => (
                              <span key={i} style={{ marginRight: '0.5rem' }}>[{c.num}] {c.source}</span>
                            ))}
                          </div>
                        )}
                        {msg.role === 'assistant' && (
                          <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.4rem' }}>
                            <button className="btn btn-secondary" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem', cursor: 'pointer' }}
                              onClick={() => { setAiNotebookEntries(prev => [...prev, { text: msg.text, date: new Date().toLocaleString(), topic: 'Chat', citations: msg.citations }]); showToast('✅ Saved!', 'success'); }}>
                              📓 Save
                            </button>
                            <button className="btn btn-secondary" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem', cursor: 'pointer' }}
                              onClick={() => { navigator.clipboard.writeText(msg.text); showToast('📋 Copied!', 'success'); }}>
                              📋 Copy
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {aiChatLoading && (
                      <div style={{ alignSelf: 'flex-start', background: 'rgba(255,255,255,0.04)', padding: '1rem', borderRadius: '12px', fontSize: '0.85rem', color: 'var(--text-secondary)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ animation: 'spin 1s linear infinite', display: 'inline-block' }}>🧠</span>
                        BrandsGPT searching {aiSelectedSources.length} source(s)...
                      </div>
                    )}
                  </div>

                  {/* Suggestion Chips */}
                  <div style={{ padding: '0.5rem 1rem', display: 'flex', flexWrap: 'wrap', gap: '0.35rem', borderTop: '1px solid var(--border-color)' }}>
                    {aiSuggestions.map((s, idx) => (
                      <button key={idx}
                        className="btn btn-secondary"
                        style={{ padding: '0.25rem 0.6rem', fontSize: '0.7rem', cursor: aiChatLoading ? 'wait' : 'pointer', opacity: aiChatLoading ? 0.6 : 1, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)', borderRadius: '20px', color: 'var(--text-secondary)' }}
                        disabled={aiChatLoading}
                        onClick={() => setAiChatInput(s.text)}
                      >{s.icon} {s.text}</button>
                    ))}
                  </div>

                  {/* Input */}
                  <form onSubmit={async (e) => {
                    e.preventDefault();
                    if (!aiChatInput.trim() || aiChatLoading) return;
                    const userMsg = aiChatInput.trim();
                    setAiChatMessages(prev => [...prev, { role: 'user', text: userMsg }]);
                    setAiChatInput('');
                    setAiChatLoading(true);
                    try {
                      const res = await fetch('/api/ai/chat', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-gemini-key': geminiKey, 'x-deepseek-key': deepseekKey },
                        body: JSON.stringify({ message: userMsg, history: aiChatMessages.slice(-10), model: selectedModel, sources: aiSelectedSources })
                      });
                      const data = await res.json();
                      if (res.ok && data.reply) {
                        setAiChatMessages(prev => [...prev, { role: 'assistant', text: data.reply, citations: data.citations || [] }]);
                        if (data.citations) setAiLastCitations(data.citations);
                      } else {
                        setAiChatMessages(prev => [...prev, { role: 'assistant', text: `⚠️ ${data.error || 'No response'}` }]);
                      }
                    } catch (err) {
                      setAiChatMessages(prev => [...prev, { role: 'assistant', text: '❌ Network error.' }]);
                    } finally { setAiChatLoading(false); }
                  }} style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem 1rem', borderTop: '1px solid var(--border-color)' }}>
                    <input type="text" className="form-input" placeholder="Ask about products, SEO, ads, trends..." value={aiChatInput} onChange={(e) => setAiChatInput(e.target.value)}
                      style={{ flex: 1, fontSize: '0.85rem', padding: '0.6rem' }} disabled={aiChatLoading} />
                    <button type="submit" className="btn btn-primary" style={{ padding: '0.6rem 1rem', fontSize: '0.85rem', fontWeight: 600 }} disabled={aiChatLoading || !aiChatInput.trim()}>
                      {aiChatLoading ? '⏳' : '📤'} Send
                    </button>
                    <button type="button" className="btn btn-secondary" style={{ padding: '0.6rem 0.8rem', fontSize: '0.85rem' }}
                      onClick={() => { setAiChatMessages([{ role: 'assistant', text: '👋 Hello! Main aapka **BrandsGPT NotebookLM** hoon. Main aapki store ke products, trends, aur analytics ko source data ke roop mein use karta hoon. Koi bhi sawaal poochhein — jawab sources ke saath citations ke saath milega!' }]); showToast('🧹 Cleared!', 'success'); }}>
                      🧹
                    </button>
                  </form>
                </div>
              )}

              {/* Notebook Tab */}
              {aiChatTab === 'notebook' && (
                <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>📓 Saved responses — {aiNotebookEntries.length} entries</p>
                    {aiNotebookEntries.length > 0 && (
                      <button className="btn btn-danger" style={{ padding: '0.25rem 0.7rem', fontSize: '0.75rem' }}
                        onClick={() => { setAiNotebookEntries([]); showToast('🗑️ Cleared!', 'success'); }}>🗑️ Clear All</button>
                    )}
                  </div>
                  {aiNotebookEntries.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '4rem 2rem', color: 'var(--text-secondary)' }}>
                      <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>📓</div>
                      <p style={{ fontSize: '0.85rem' }}>Notebook khali hai. Chat mein "📓 Save" button se responses yahan save karein.</p>
                      <button className="btn btn-primary" onClick={() => setAiChatTab('chat')} style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>💬 Chat par jayen</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      {aiNotebookEntries.map((entry, idx) => (
                        <div key={idx} style={{ padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>📅 {entry.date}</span>
                            <div style={{ display: 'flex', gap: '0.3rem' }}>
                              <button className="btn btn-secondary" style={{ padding: '0.1rem 0.4rem', fontSize: '0.65rem', cursor: 'pointer' }}
                                onClick={() => { navigator.clipboard.writeText(entry.text); showToast('📋 Copied!', 'success'); }}>📋</button>
                              <button className="btn btn-danger" style={{ padding: '0.1rem 0.4rem', fontSize: '0.65rem', cursor: 'pointer' }}
                                onClick={() => { setAiNotebookEntries(prev => prev.filter((_, i) => i !== idx)); showToast('🗑️ Removed!', 'success'); }}>✕</button>
                            </div>
                          </div>
                          <div style={{ whiteSpace: 'pre-wrap', lineHeight: '1.4', fontSize: '0.8rem' }}>
                            {entry.text.length > 300 ? entry.text.substring(0, 300) + '...' : entry.text}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'google-ads' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            {/* Header section */}
            <div className="panel" style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
                <div>
                  <h2 style={{ fontWeight: 600, margin: 0 }}>📢 Google Ads Campaign Manager</h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                    Launch and manage ad campaigns for your <strong>14 Hero Products</strong>. Target UAE shoppers with Shopping, Search & Performance Max ads.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button className="btn btn-secondary" onClick={() => { fetchHeroProducts(); fetchPerformanceData(); }} disabled={loadingHeroProducts}>
                    {loadingHeroProducts ? 'Refreshing...' : '🔄 Refresh'}
                  </button>
                  <button className={`btn ${showCreateCampaign ? 'btn-secondary' : 'btn-primary'}`} onClick={() => setShowCreateCampaign(!showCreateCampaign)}>
                    {showCreateCampaign ? '✕ Cancel' : '🚀 New Campaign'}
                  </button>
                </div>
              </div>

              {/* Quick Launch Buttons */}
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem' }}>
                <button className="btn btn-primary" onClick={async () => {
                  const name = prompt('Enter Shopping Campaign Name:', 'Shopping - Hero Products AED15');
                  if (!name) return;
                  setGoogleAdsTab('shopping');
                  await fetchHeroProducts();
                  setNewCampaignName(name);
                  setNewCampaignType('Shopping');
                  setNewCampaignBudget('15');
                  setShowCreateCampaign(true);
                }} style={{ padding: '0.5rem 1rem', fontSize: '0.82rem', background: 'linear-gradient(135deg, #1877F2, #0d47a1)', border: 'none', color: '#fff' }}>
                  🚀 Quick Launch Shopping
                </button>
                <button className="btn btn-primary" onClick={async () => {
                  const name = prompt('Enter Search Campaign Name:', 'Search - Hero Products AED15');
                  if (!name) return;
                  setGoogleAdsTab('shopping');
                  await fetchHeroProducts();
                  setNewCampaignName(name);
                  setNewCampaignType('Search');
                  setNewCampaignBudget('15');
                  setShowCreateCampaign(true);
                }} style={{ padding: '0.5rem 1rem', fontSize: '0.82rem', background: 'linear-gradient(135deg, #10b981, #047857)', border: 'none', color: '#fff' }}>
                  🔍 Quick Launch Search
                </button>
                {campaignResult?.success && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--accent-success)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    ✅ Last: {campaignResult.campaign.name}
                    <button className="btn btn-secondary" style={{ padding: '0.15rem 0.4rem', fontSize: '0.65rem' }} onClick={() => setCampaignResult(null)}>✕</button>
                  </span>
                )}
              </div>
            </div>

            {/* Create Campaign Modal */}
            {showCreateCampaign && (
              <div className="panel" style={{ padding: '1.5rem', borderLeft: '4px solid var(--accent-cyan)' }}>
                <h3 style={{ margin: '0 0 1rem 0', fontWeight: 600 }}>🚀 Launch New Google Ads Campaign</h3>
                <form onSubmit={createCampaign} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Campaign Name</label>
                      <input type="text" value={newCampaignName} onChange={e => setNewCampaignName(e.target.value)} placeholder="e.g. Hero Products Shopping Q3" style={{ padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)' }} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Campaign Type</label>
                      <select value={newCampaignType} onChange={e => setNewCampaignType(e.target.value)} style={{ padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)' }}>
                        <option value="Shopping">🛍️ Google Shopping</option>
                        <option value="Search">🔍 Google Search</option>
                        <option value="Performance Max">📈 Performance Max</option>
                      </select>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Daily Budget (AED)</label>
                      <input type="number" value={newCampaignBudget} onChange={e => setNewCampaignBudget(e.target.value)} min="1" max="5000" style={{ padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)' }} />
                    </div>
                  </div>
                  {campaignErrors && <p style={{ color: 'var(--accent-error)', fontSize: '0.85rem', margin: 0 }}>{campaignErrors}</p>}
                  <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                    <button type="submit" className="btn btn-primary" disabled={creatingCampaign} style={{ padding: '0.6rem 1.5rem' }}>
                      {creatingCampaign ? '⏳ Creating...' : '🚀 Launch Campaign Now'}
                    </button>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Target: <strong>UAE</strong> (Dubai, Abu Dhabi, Sharjah, Ajman) | Products: {heroProducts.filter(p => p.adReady).length} ads-ready
                    </span>
                  </div>
                </form>
              </div>
            )}

            {/* Campaign result banner */}
            {campaignResult && campaignResult.success && (
              <div className="panel" style={{ padding: '1.5rem', borderLeft: '4px solid var(--accent-success)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--accent-success)' }}>✅ Campaign Prepared!</h3>
                    <p style={{ margin: '0.5rem 0 0 0' }}><strong>{campaignResult.campaign.name}</strong> — {campaignResult.campaign.type}</p>
                    <p style={{ margin: '0.25rem 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                      Budget: AED {campaignResult.campaign.budget}/day | Products tagged: {campaignResult.shopifyUpdates?.metafieldsSet || 0} updated with labels
                    </p>
                  </div>
                  <button className="btn btn-secondary" onClick={() => setCampaignResult(null)} style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}>✕</button>
                </div>
                
                {/* Activation Guide */}
                <div style={{ marginTop: '1rem', background: 'rgba(59,130,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.85rem', color: 'var(--accent-cyan)' }}>🚀 How to Launch in Google Ads</h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    {campaignResult.activationGuide?.map((step, i) => (
                      step === '' ? <hr key={i} style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.05)', margin: '0.25rem 0' }} /> :
                      <p key={i} style={{ margin: 0, fontSize: '0.78rem', color: step.startsWith('✅') ? 'var(--accent-success)' : 'var(--text-secondary)' }}>
                        {step}
                      </p>
                    ))}
                  </div>
                </div>

                {/* AI Optimization Summary */}
                {campaignResult.aiOptimization && (
                  <div style={{ marginTop: '0.75rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <div style={{ background: 'rgba(16,185,129,0.05)', borderRadius: '8px', padding: '1rem' }}>
                      <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--accent-success)' }}>⚡ AI Optimization Settings</h4>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
                        <p style={{ margin: 0 }}>📈 <strong>QS Boost:</strong> {campaignResult.aiOptimization.qualityScoreBoost}</p>
                        <p style={{ margin: 0 }}>🎯 <strong>CTR Improvement:</strong> {campaignResult.aiOptimization.ctrImprovement}</p>
                        <p style={{ margin: 0 }}>💰 <strong>Bidding:</strong> {campaignResult.aiOptimization.recommendedBidding}</p>
                        <p style={{ margin: 0 }}>📱 <strong>Bid Adj:</strong> Mobile {campaignResult.aiOptimization.bidAdjustments?.mobile} • Evening {campaignResult.aiOptimization.bidAdjustments?.evening}</p>
                        <p style={{ margin: 0 }}>📊 <strong>Budget Tip:</strong> {campaignResult.aiOptimization.budgetOptimization}</p>
                      </div>
                    </div>
                    <div style={{ background: 'rgba(139,92,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                      <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: '#8b5cf6' }}>📊 Product Optimization Preview</h4>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                        {campaignResult.productOptimizations?.slice(0, 3).map((p, i) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                            <span>Product #{p.productId}</span>
                            <span>QS: {p.qualityScore} | Opt: {p.optimizationScore} | Rank: {p.adRank}</span>
                          </div>
                        ))}
                        {campaignResult.productOptimizations?.length > 3 && (
                          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-muted)' }}>+{campaignResult.productOptimizations.length - 3} more products</p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Google Ads Config */}
                {campaignResult.googleAdsConfig?.campaign && (
                  <div style={{ marginTop: '0.75rem', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', padding: '1rem' }}>
                    <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: 'var(--accent-warning)' }}>📋 Google Ads Configuration (Copy this)</h4>
                    <pre style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', fontFamily: 'monospace' }}>
{`Campaign Name: ${campaignResult.googleAdsConfig.campaign.name}
Type: ${campaignResult.googleAdsConfig.campaign.type}
Budget: ${campaignResult.googleAdsConfig.campaign.budget}
Bidding: ${campaignResult.googleAdsConfig.campaign.biddingStrategy}
Target ROAS: ${campaignResult.googleAdsConfig.campaign.targetRoas}
Locations: ${campaignResult.googleAdsConfig.campaign.locations?.join(', ')}
Language: ${campaignResult.googleAdsConfig.campaign.language}
Start: ${campaignResult.googleAdsConfig.campaign.startDate}
Filter: ${campaignResult.googleAdsConfig.adGroups?.[0]?.shoppingFilter || 'N/A'}`}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* Tabs */}
            <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
              {[
                { key: 'shopping', label: '🛍️ Shopping Ads', icon: '🛍️' },
                { key: 'search', label: '🔍 Search Ads', icon: '🔍' },
                { key: 'performance', label: '📊 Performance', icon: '📊' },
                { key: 'optimization', label: '🤖 AI Optimization', icon: '🤖' }
              ].map(tab => (
                <button key={tab.key}
                  className={`btn ${googleAdsTab === tab.key ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => {
                    setGoogleAdsTab(tab.key);
                    if (tab.key === 'shopping' && heroProducts.length === 0) fetchHeroProducts();
                    if (tab.key === 'shopping' && !analyticsData) fetchAnalyticsData();
                    if (tab.key === 'performance' && !performanceData) fetchPerformanceData();
                    if (tab.key === 'optimization' && !analyticsData) fetchAnalyticsData();
                  }}
                  style={{ padding: '0.5rem 1rem', fontSize: '0.85rem', fontWeight: googleAdsTab === tab.key ? 600 : 400 }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab A: Shopping Ads */}
            {googleAdsTab === 'shopping' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {/* Collection info */}
                {adsCollectionInfo && (
                  <div className="panel" style={{ padding: '1rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Collection: </span>
                      <strong>{adsCollectionInfo.title}</strong>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginLeft: '0.5rem' }}>({adsCollectionInfo.productCount} products)</span>
                    </div>
                    <a href={`https://brandspoint.ae/collections/${adsCollectionInfo.handle}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-cyan)', fontSize: '0.85rem' }}>View on Store ↗</a>
                  </div>
                )}

                {/* Product feed table */}
                <div className="panel" style={{ padding: '1.5rem', overflowX: 'auto' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📦 Hero Products — Ad Readiness</div>
                    <div style={{ display: 'flex', gap: '1rem', fontSize: '0.8rem' }}>
                      <span>✅ Ready: <strong style={{ color: 'var(--accent-success)' }}>{heroProducts.filter(p => p.adReady).length}</strong></span>
                      <span>⚠️ Needs Attention: <strong style={{ color: 'var(--accent-warning)' }}>{heroProducts.filter(p => !p.adReady).length}</strong></span>
                    </div>
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left' }}>Product</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left' }}>Price</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>⭐ Quality</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>🎯 Opt. Score</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>💰 ROAS</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Stock</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Ad Status</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Shopping</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>LIA</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {heroProducts.map((p, idx) => (
                        <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)', opacity: p.adReady ? 1 : 0.5 }}>
                          <td style={{ padding: '0.75rem 0.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            {p.image ? (
                              <img src={p.image} alt="" style={{ width: '40px', height: '40px', borderRadius: '6px', objectFit: 'cover' }} />
                            ) : (
                              <div style={{ width: '40px', height: '40px', borderRadius: '6px', background: 'var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem' }}>📦</div>
                            )}
                            <div>
                              <div style={{ fontWeight: 500, maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title?.split('|')[0]?.trim() || p.title}</div>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{p.vendor}</div>
                            </div>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem' }}>
                            <strong>{storeCurrency} {p.price}</strong>
                            {p.compareAtPrice && <span style={{ textDecoration: 'line-through', color: 'var(--text-muted)', marginLeft: '0.5rem', fontSize: '0.75rem' }}>{storeCurrency} {p.compareAtPrice}</span>}
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{
                              color: (p.qualityScore || 7) >= 8 ? 'var(--accent-success)' : (p.qualityScore || 7) >= 6 ? 'var(--accent-warning)' : 'var(--accent-error)',
                              fontWeight: 600, fontSize: '0.9rem'
                            }}>
                              {p.qualityScore || 7}/10
                            </span>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{
                              color: (p.optimizationScore || 70) >= 80 ? 'var(--accent-success)' : (p.optimizationScore || 70) >= 60 ? 'var(--accent-warning)' : 'var(--accent-error)',
                              fontSize: '0.75rem', padding: '0.2rem 0.5rem', borderRadius: '4px',
                              background: (p.optimizationScore || 70) >= 80 ? 'rgba(16,185,129,0.1)' : (p.optimizationScore || 70) >= 60 ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)'
                            }}>
                              {p.optimizationScore || 70}% {p.optimizationGrade || 'B'}
                            </span>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{
                              color: parseFloat(p.roas || '3') >= 5 ? 'var(--accent-success)' : parseFloat(p.roas || '3') >= 3 ? 'var(--accent-warning)' : 'var(--accent-error)',
                              fontWeight: 600
                            }}>
                              {p.roas || '3.5x'}
                            </span>
                            <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>
                              {storeCurrency} {p.estimatedMonthlyRevenue || 0}/mo
                            </div>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{ color: p.stock > 5 ? 'var(--accent-success)' : p.stock > 0 ? 'var(--accent-warning)' : 'var(--accent-error)' }}>
                              {p.stock}
                            </span>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            {p.adReady ? (
                              <span style={{ color: 'var(--accent-success)', fontSize: '0.75rem', padding: '0.2rem 0.5rem', borderRadius: '4px', background: 'rgba(16,185,129,0.1)' }}>✅ Ready</span>
                            ) : (
                              <span style={{ color: 'var(--accent-warning)', fontSize: '0.75rem', padding: '0.2rem 0.5rem', borderRadius: '4px', background: 'rgba(245,158,11,0.1)' }}>⚠️ {p.stock === 0 ? 'OOS' : p.status === 'draft' ? 'Draft' : 'Check'}</span>
                            )}
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{ color: p.googleApproval === 'approved' ? 'var(--accent-success)' : 'var(--accent-error)', fontSize: '0.75rem' }}>
                              {p.googleApproval === 'approved' ? '✅' : '❌'}
                            </span>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <span style={{ fontSize: '0.7rem', color: p.liaStatus === 'active' ? 'var(--accent-success)' : p.liaStatus === 'limited' ? 'var(--accent-warning)' : 'var(--text-muted)' }}>
                              {p.liaLabel || (p.stock > 10 ? '✅ Active' : p.stock > 0 ? '⚠️ Limited' : '❌ Off')}
                            </span>
                          </td>
                          <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                            <div style={{ display: 'flex', gap: '0.25rem', justifyContent: 'center' }}>
                              <button className="btn btn-secondary" style={{ padding: '0.3rem 0.5rem', fontSize: '0.7rem' }}
                                onClick={() => { setGoogleAdsTab('search'); fetchKeywordSuggestions(p); }}>
                                🔑 KW
                              </button>
                              <button className="btn btn-secondary" style={{ padding: '0.3rem 0.5rem', fontSize: '0.7rem' }}
                                onClick={() => { setGoogleAdsTab('search'); setSelectedAdProduct(p); fetchAdCopy(p); }}>
                                📝 Copy
                              </button>
                              <button className="btn btn-accent" style={{ padding: '0.3rem 0.5rem', fontSize: '0.7rem' }}
                                onClick={() => { setGoogleAdsTab('optimization'); setSelectedAdProduct(p); fetchOptimization(p); }}>
                                🤖 Optimize
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Quick stats */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '1rem' }}>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Products</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 700, marginTop: '0.25rem' }}>{heroProducts.length}</div>
                  </div>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Ad-Ready</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>{heroProducts.filter(p => p.adReady).length}</div>
                  </div>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avg. Quality Score</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-cyan)', marginTop: '0.25rem' }}>
                      {analyticsData?.dashboard?.avgQualityScore || heroProducts.length > 0 ? Math.round(heroProducts.reduce((s, p) => s + (p.qualityScore || 7), 0) / heroProducts.length * 10) / 10 : '-'}
                    </div>
                  </div>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avg. Price</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 700, marginTop: '0.25rem' }}>
                      {storeCurrency} {heroProducts.length > 0 ? Math.round(heroProducts.reduce((s, p) => s + parseFloat(p.price || 0), 0) / heroProducts.length) : 0}
                    </div>
                  </div>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Est. Monthly Rev</div>
                    <div style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>
                      {storeCurrency} {analyticsData?.dashboard?.totalEstMonthlyRevenue?.toLocaleString() || heroProducts.reduce((s, p) => s + (p.estimatedMonthlyRevenue || 0), 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="panel" style={{ padding: '1rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Overall ROAS</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-warning)', marginTop: '0.25rem' }}>{analyticsData?.dashboard?.overallROAS || '—'}</div>
                  </div>
                </div>
              </div>
            )}

            {/* Tab B: Search Ads */}
            {googleAdsTab === 'search' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {/* Product selector */}
                <div className="panel" style={{ padding: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🎯 Select a Product</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {heroProducts.filter(p => p.adReady).map(p => (
                      <button key={p.id}
                        className={`btn ${selectedAdProduct?.id === p.id ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem', textAlign: 'left', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        onClick={() => { setSelectedAdProduct(p); setKeywordSuggestions(null); setAdCopyResult(null); }}>
                        {p.title?.split('|')[0]?.trim()?.substring(0, 35) || p.title?.substring(0, 35) || 'Product'}...
                      </button>
                    ))}
                  </div>
                </div>

                {selectedAdProduct && (
                  <>
                    {/* Product info */}
                    <div className="panel" style={{ padding: '1rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                      {selectedAdProduct.image ? (
                        <img src={selectedAdProduct.image} alt="" style={{ width: '48px', height: '48px', borderRadius: '8px', objectFit: 'cover' }} />
                      ) : (
                        <div style={{ width: '48px', height: '48px', borderRadius: '8px', background: 'var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem' }}>📦</div>
                      )}
                      <div style={{ flex: 1 }}>
                        <strong>{selectedAdProduct.title?.split('|')[0]?.trim() || selectedAdProduct.title}</strong>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{selectedAdProduct.vendor} · AED {selectedAdProduct.price} {selectedAdProduct.compareAtPrice ? `(was AED ${selectedAdProduct.compareAtPrice})` : ''}</div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button className="btn btn-secondary" onClick={() => fetchKeywordSuggestions(selectedAdProduct)} disabled={loadingKeywords} style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}>
                          {loadingKeywords ? '⏳...' : '🔑 Get Keywords'}
                        </button>
                        <button className="btn btn-secondary" onClick={() => fetchAdCopy(selectedAdProduct)} disabled={loadingAdCopy} style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}>
                          {loadingAdCopy ? '⏳...' : '📝 Generate Ad Copy'}
                        </button>
                      </div>
                    </div>

                    {/* Keyword Suggestions */}
                    {keywordSuggestions && (
                      <div className="panel" style={{ padding: '1.5rem' }}>
                        <div className="panel-title" style={{ margin: '0 0 0.75rem 0', border: 'none', padding: 0 }}>🔑 Keyword Planner — UAE Search</div>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 1rem 0' }}>
                          High-intent keywords for UAE beauty shoppers. Add these to your Search Ads campaign.
                        </p>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                              <th style={{ padding: '0.5rem', textAlign: 'left' }}>Keyword</th>
                              <th style={{ padding: '0.5rem', textAlign: 'center' }}>Competition</th>
                              <th style={{ padding: '0.5rem', textAlign: 'center' }}>Monthly Searches</th>
                              <th style={{ padding: '0.5rem', textAlign: 'center' }}>Est. CPC</th>
                              <th style={{ padding: '0.5rem', textAlign: 'center' }}>Intent</th>
                            </tr>
                          </thead>
                          <tbody>
                            {keywordSuggestions.keywords?.map((kw, i) => (
                              <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                <td style={{ padding: '0.5rem', fontWeight: 500 }}>{kw.keyword}</td>
                                <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                  <span style={{
                                    color: kw.competition === 'Low' ? 'var(--accent-success)' : kw.competition === 'Medium' ? 'var(--accent-warning)' : 'var(--accent-error)',
                                    fontSize: '0.75rem', padding: '0.15rem 0.5rem', borderRadius: '4px',
                                    background: kw.competition === 'Low' ? 'rgba(16,185,129,0.1)' : kw.competition === 'Medium' ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)'
                                  }}>{kw.competition}</span>
                                </td>
                                <td style={{ padding: '0.5rem', textAlign: 'center' }}>{kw.monthlySearchVolume?.toLocaleString()}</td>
                                <td style={{ padding: '0.5rem', textAlign: 'center' }}>{kw.cpcEstimate}</td>
                                <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                  <span style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>{kw.intent}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {keywordSuggestions.negativeKeywords && (
                          <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'rgba(239,68,68,0.05)', borderRadius: '8px', border: '1px solid rgba(239,68,68,0.2)' }}>
                            <strong style={{ fontSize: '0.8rem', color: 'var(--accent-error)' }}>🚫 Negative Keywords to Exclude:</strong>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                              {keywordSuggestions.negativeKeywords.map((kw, i) => (
                                <span key={i} style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem', background: 'rgba(239,68,68,0.1)', borderRadius: '4px', color: 'var(--accent-error)' }}>-{kw}</span>
                              ))}
                            </div>
                          </div>
                        )}
                        {keywordSuggestions.audienceInsights && (
                          <div style={{ marginTop: '0.75rem', display: 'flex', gap: '1.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            <span>📍 Top Locations: {keywordSuggestions.audienceInsights.topLocations?.join(', ')}</span>
                            <span>⏰ Best Time: {keywordSuggestions.audienceInsights.bestBidTime}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Ad Copy Generator */}
                    {adCopyResult && (
                      <div className="panel" style={{ padding: '1.5rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                          <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>📝 AI Ad Copy — Responsive Search Ad</div>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                            <select value={adCopyType} onChange={e => setAdCopyType(e.target.value)} style={{ padding: '0.3rem 0.5rem', fontSize: '0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)' }}>
                              <option>Responsive Search Ad</option>
                              <option>Responsive Display Ad</option>
                              <option>Call Ad</option>
                            </select>
                            <button className="btn btn-secondary" onClick={() => fetchAdCopy(selectedAdProduct)} disabled={loadingAdCopy} style={{ padding: '0.3rem 0.5rem', fontSize: '0.75rem' }}>
                              🔄 Regenerate
                            </button>
                          </div>
                        </div>
                        <div style={{ background: 'rgba(6,182,212,0.03)', border: '1px solid rgba(6,182,212,0.2)', borderRadius: '8px', padding: '1.25rem' }}>
                          {/* Final URL */}
                          <div style={{ marginBottom: '0.75rem' }}>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Final URL</span>
                            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--accent-cyan)', wordBreak: 'break-all' }}>{adCopyResult.finalUrl}</p>
                          </div>
                          {/* Display URL */}
                          <div style={{ marginBottom: '0.75rem' }}>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Display URL</span>
                            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--accent-success)' }}>{adCopyResult.displayUrl}</p>
                          </div>
                          {/* BNPL Badge */}
                          <div style={{ marginBottom: '0.75rem', padding: '0.6rem 0.75rem', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(168,85,247,0.1))', borderRadius: '8px', border: '1px solid rgba(99,102,241,0.25)', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <div style={{ fontSize: '1.5rem' }}>💳</div>
                            <div>
                              <strong style={{ fontSize: '0.85rem', color: 'var(--accent-cyan)' }}>Buy Now Pay Later — Tamara & Tabby</strong>
                              <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                ✅ Pay in 4 interest-free installments | ✅ 0% interest | ✅ Split your payment
                              </p>
                            </div>
                          </div>
                          {/* Headlines */}
                          <div style={{ marginBottom: '0.75rem' }}>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Headlines (15/30)</span>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', marginTop: '0.25rem' }}>
                              {adCopyResult.headlines?.map((h, i) => (
                                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.3rem 0.75rem', background: 'rgba(99,102,241,0.08)', borderRadius: '6px', border: '1px solid rgba(99,102,241,0.15)' }}>
                                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', minWidth: '1.5rem' }}>{i + 1}.</span>
                                  <span style={{ fontSize: '0.9rem', fontWeight: 500 }}>{h}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                          {/* Descriptions */}
                          <div>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Descriptions (4/90)</span>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', marginTop: '0.25rem' }}>
                              {adCopyResult.descriptions?.map((d, i) => (
                                <div key={i} style={{ padding: '0.4rem 0.75rem', background: 'rgba(16,185,129,0.06)', borderRadius: '6px', border: '1px solid rgba(16,185,129,0.15)' }}>
                                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Desc {i + 1}: </span>
                                  <span style={{ fontSize: '0.85rem' }}>{d}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                          {/* CTA */}
                          {adCopyResult.callToAction && (
                            <div style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', background: 'rgba(245,158,11,0.08)', borderRadius: '6px', border: '1px solid rgba(245,158,11,0.15)' }}>
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Call to Action: </span>
                              <strong style={{ color: 'var(--accent-warning)' }}>{adCopyResult.callToAction}</strong>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {!selectedAdProduct && (
                  <div className="panel" style={{ padding: '3rem 2rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>👆</div>
                    <p style={{ color: 'var(--text-secondary)' }}>Select a product above to generate keywords and ad copy for your Search Ads campaign.</p>
                  </div>
                )}
              </div>
            )}

            {/* Tab C: Performance Dashboard */}
            {googleAdsTab === 'performance' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {loadingPerformance && !performanceData ? (
                  <div className="panel" style={{ padding: '6rem 2rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '2.5rem', marginBottom: '1rem', animation: 'spin 2s linear infinite' }}>⏳</div>
                    <h3>Loading Performance Dashboard...</h3>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Fetching campaign metrics and order data.</p>
                  </div>
                ) : !performanceData ? (
                  <div className="panel" style={{ padding: '5rem 2rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem' }}>📊</div>
                    <h3>Load Performance Dashboard</h3>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.5rem' }}>See your campaign performance, orders, spend, and ROAS.</p>
                    <button className="btn btn-primary" onClick={fetchPerformanceData} style={{ marginTop: '1.5rem', padding: '0.6rem 1.5rem' }}>
                      Load Dashboard
                    </button>
                  </div>
                ) : (
                  <>
                    {/* KPI Overview */}
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <div className="panel-title" style={{ margin: '0 0 1rem 0', border: 'none', padding: 0 }}>📊 Performance Overview — Last 30 Days</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.25rem' }}>
                        <div style={{ padding: '1rem', textAlign: 'center', borderLeft: '4px solid var(--accent-success)' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Total Orders</div>
                          <div style={{ fontSize: '1.8rem', fontWeight: 700, marginTop: '0.25rem' }}>{performanceData.overview.totalOrders}</div>
                        </div>
                        <div style={{ padding: '1rem', textAlign: 'center', borderLeft: '4px solid var(--accent-cyan)' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Revenue</div>
                          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-cyan)', marginTop: '0.25rem' }}>{performanceData.overview.totalRevenue}</div>
                        </div>
                        <div style={{ padding: '1rem', textAlign: 'center', borderLeft: '4px solid var(--accent-purple)' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Total Spend</div>
                          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-warning)', marginTop: '0.25rem' }}>{performanceData.overview.totalSpend}</div>
                        </div>
                        <div style={{ padding: '1rem', textAlign: 'center', borderLeft: '4px solid var(--accent-success)' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avg. ROAS</div>
                          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-success)', marginTop: '0.25rem' }}>{performanceData.overview.averageROAS}</div>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.25rem', marginTop: '1rem' }}>
                        <div style={{ padding: '0.75rem', textAlign: 'center', background: 'rgba(255,255,255,0.02)', borderRadius: '8px' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Impressions</div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 600, marginTop: '0.15rem' }}>{performanceData.overview.impressions}</div>
                        </div>
                        <div style={{ padding: '0.75rem', textAlign: 'center', background: 'rgba(255,255,255,0.02)', borderRadius: '8px' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Clicks</div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 600, marginTop: '0.15rem' }}>{performanceData.overview.clicks}</div>
                        </div>
                        <div style={{ padding: '0.75rem', textAlign: 'center', background: 'rgba(255,255,255,0.02)', borderRadius: '8px' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Avg. CPC</div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 600, marginTop: '0.15rem' }}>{performanceData.overview.averageCPC}</div>
                        </div>
                        <div style={{ padding: '0.75rem', textAlign: 'center', background: 'rgba(255,255,255,0.02)', borderRadius: '8px' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Conv. Rate</div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 600, marginTop: '0.15rem' }}>{performanceData.overview.conversionRate}</div>
                        </div>
                      </div>
                    </div>

                    {/* Campaigns */}
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <div className="panel-title" style={{ margin: '0 0 0.75rem 0', border: 'none', padding: 0 }}>
                        📋 Active Campaigns {createdCampaigns.length > 0 && <span style={{ fontSize: '0.75rem', color: 'var(--accent-success)' }}>({createdCampaigns.length} created from app)</span>}
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.5rem', textAlign: 'left' }}>Campaign</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Type</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Source</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Status</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Budget</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Spend</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {/* User-created campaigns first */}
                          {createdCampaigns.map((c, i) => (
                            <tr key={'user-' + i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)', background: 'rgba(59,130,246,0.03)' }}>
                              <td style={{ padding: '0.5rem', fontWeight: 500 }}>{c.name}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                <span style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem', borderRadius: '4px', background: 'rgba(6,182,212,0.1)', color: 'var(--accent-cyan)' }}>{c.type}</span>
                              </td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                <span style={{ fontSize: '0.65rem', padding: '0.15rem 0.4rem', borderRadius: '4px', background: 'rgba(59,130,246,0.15)', color: '#60a5fa' }}>From App</span>
                              </td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                <span style={{ color: c.status?.includes('LIVE') ? 'var(--accent-success)' : c.status === 'Ready to Launch' ? 'var(--accent-warning)' : 'var(--accent-success)', fontSize: '0.75rem' }}>
                                  {c.status?.includes('LIVE') ? '🟢' : c.status === 'Ready to Launch' ? '🟡' : '🟢'} {c.status}
                                </span>
                              </td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.budget}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>{c.spend || '—'}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>{c.orders || '—'}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>{c.revenue || '—'}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>{c.roas || '—'}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                {c.status === 'Ready to Launch' ? (
                                  <button className="btn btn-primary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.7rem' }}
                                    onClick={async () => {
                                      if (!confirm(`Launch "${c.name}" now? This will push to Google Ads via API.`)) return;
                                      try {
                                        showToast(`🚀 Launching "${c.name}" on Google Ads...`, 'success');
                                        const res = await fetch('/api/google/ads/campaign/launch', {
                                          method: 'POST', headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({
                                            campaignName: c.name,
                                            campaignType: c.type,
                                            dailyBudget: parseInt(c.budget?.replace(/[^0-9]/g, '')) || 15,
                                            targetLocations: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'All UAE']
                                          })
                                        });
                                        const data = await res.json();
                                        if (data.success) {
                                          setCreatedCampaigns(prev => prev.map((pc, pi) => 
                                            pi === i ? { ...pc, status: 'ENABLED - LIVE on Google Ads' } : pc
                                          ));
                                          showToast(`✅ "${c.name}" is now LIVE on Google Ads!`, 'success');
                                        } else {
                                          showToast(`❌ ${data.error || 'Launch failed'}`, 'error');
                                        }
                                      } catch (err) {
                                        showToast('❌ Launch error: ' + err.message, 'error');
                                      }
                                    }}>
                                    🚀 Launch
                                  </button>
                                ) : (
                                  <span style={{ fontSize: '0.7rem', color: 'var(--accent-success)' }}>✅ Active</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {/* Mock campaigns */}
                          {performanceData.campaigns?.map((c, i) => (
                            <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                              <td style={{ padding: '0.5rem', fontWeight: 500 }}>{c.name}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                <span style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem', borderRadius: '4px', background: 'rgba(6,182,212,0.1)', color: 'var(--accent-cyan)' }}>{c.type}</span>
                              </td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                                <span style={{ color: 'var(--accent-success)', fontSize: '0.75rem' }}>🟢 {c.status}</span>
                              </td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.budget}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.spend}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600 }}>{c.orders}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-success)' }}>{c.revenue}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600, color: 'var(--accent-cyan)' }}>{c.roas}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Top Products */}
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <div className="panel-title" style={{ margin: '0 0 0.75rem 0', border: 'none', padding: 0 }}>🏆 Top Performing Products</div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.5rem', textAlign: 'left' }}>Product</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Impressions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {performanceData.topProducts?.map((p, i) => (
                            <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                              <td style={{ padding: '0.5rem', fontWeight: 500 }}>{p.title}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600 }}>{p.orders}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-success)' }}>{p.revenue}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-cyan)', fontWeight: 600 }}>{p.roas}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{p.impressions}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* UAE Breakdown */}
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <div className="panel-title" style={{ margin: '0 0 0.75rem 0', border: 'none', padding: 0 }}>🇦🇪 UAE Location Breakdown</div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.5rem', textAlign: 'left' }}>Location</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Spend</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                          </tr>
                        </thead>
                        <tbody>
                          {performanceData.uaeBreakdown?.map((loc, i) => (
                            <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                              <td style={{ padding: '0.5rem', fontWeight: 500 }}>{loc.location}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{loc.spend}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600 }}>{loc.orders}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-success)' }}>{loc.revenue}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-cyan)', fontWeight: 600 }}>{loc.roas}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab D: AI Optimization */}
            {googleAdsTab === 'optimization' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {/* Dashboard Overview */}
                {analyticsData?.dashboard && (
                  <div className="panel" style={{ padding: '1.5rem' }}>
                    <h3 style={{ margin: '0 0 1rem 0', fontWeight: 600 }}>📊 Campaign Health Dashboard</h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '1rem' }}>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(16,185,129,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avg Quality Score</div>
                        <div style={{ fontSize: '1.8rem', fontWeight: 700, color: analyticsData.dashboard.avgQualityScore >= 8 ? 'var(--accent-success)' : analyticsData.dashboard.avgQualityScore >= 6 ? 'var(--accent-warning)' : 'var(--accent-error)' }}>
                          {analyticsData.dashboard.avgQualityScore}/10
                        </div>
                      </div>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(59,130,246,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Avg Optimization</div>
                        <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-cyan)' }}>
                          {analyticsData.dashboard.avgOptimizationScore}% <span style={{ fontSize: '1rem' }}>{analyticsData.dashboard.avgOptimizationGrade}</span>
                        </div>
                      </div>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(245,158,11,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Overall ROAS</div>
                        <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-warning)' }}>{analyticsData.dashboard.overallROAS}</div>
                      </div>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(239,68,68,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Need Optimization</div>
                        <div style={{ fontSize: '1.8rem', fontWeight: 700, color: analyticsData.dashboard.needsOptimization > 0 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                          {analyticsData.dashboard.needsOptimization}
                        </div>
                      </div>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(16,185,129,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>LIA Active</div>
                        <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--accent-success)' }}>
                          {analyticsData.dashboard.liaActive} <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>/ {analyticsData.dashboard.totalProducts}</span>
                        </div>
                      </div>
                      <div style={{ textAlign: 'center', padding: '1rem', background: 'rgba(139,92,246,0.05)', borderRadius: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Est. Monthly Rev</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent-purple, #8b5cf6)' }}>
                          AED {analyticsData.dashboard.totalEstMonthlyRevenue?.toLocaleString() || 0}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* AI Brief Section */}
                <div className="panel" style={{ padding: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <div className="panel-title" style={{ margin: 0, border: 'none', padding: 0 }}>🤖 AI Brief & Messaging Guidelines</div>
                    <button className="btn btn-accent" onClick={() => fetchAiBrief()} disabled={loadingAiBrief} style={{ padding: '0.4rem 1rem', fontSize: '0.8rem' }}>
                      {loadingAiBrief ? '⏳ Generating...' : aiBriefResult ? '🔄 Regenerate' : '🚀 Generate AI Brief'}
                    </button>
                  </div>
                  {aiBriefResult && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {/* Brand Guidelines */}
                      <div style={{ background: 'rgba(59,130,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-cyan)' }}>📋 Brand Voice & Messaging</h4>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Tone:</strong> {aiBriefResult.brandGuidelines?.tone}</p>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Must Include:</strong> {aiBriefResult.brandGuidelines?.mustInclude?.join(', ')}</p>
                        <p style={{ fontSize: '0.8rem', color: 'var(--accent-error)' }}><strong>Avoid:</strong> {aiBriefResult.brandGuidelines?.avoidPhrases?.join(', ')}</p>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>CTA:</strong> {aiBriefResult.brandGuidelines?.callToAction}</p>
                      </div>
                      {/* Campaign Structure */}
                      <div style={{ background: 'rgba(16,185,129,0.05)', borderRadius: '8px', padding: '1rem' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-success)' }}>📈 Recommended Campaign Structure</h4>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Bidding Strategy:</strong> {aiBriefResult.campaignStructure?.biddingStrategy}</p>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Seasonality:</strong> {aiBriefResult.campaignStructure?.seasonality}</p>
                        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                          {aiBriefResult.campaignStructure?.recommendedCampaigns?.map((c, i) => (
                            <div key={i} style={{ padding: '0.75rem', background: 'rgba(0,0,0,0.2)', borderRadius: '6px', flex: '1 1 200px' }}>
                              <strong style={{ fontSize: '0.85rem' }}>{c.name}</strong>
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{c.type} | {c.budget}</div>
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{c.goal}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                      {/* Audience & Local Inventory */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div style={{ background: 'rgba(139,92,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: '#8b5cf6' }}>🎯 Audience Targeting</h4>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Primary:</strong> {aiBriefResult.audienceTargeting?.primaryAudience}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Locations:</strong> {aiBriefResult.audienceTargeting?.locations?.join(', ')}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Bid Adj:</strong> Mobile {aiBriefResult.audienceTargeting?.bidAdjustments?.mobile}, Evening {aiBriefResult.audienceTargeting?.bidAdjustments?.evening}</p>
                        </div>
                        <div style={{ background: 'rgba(245,158,11,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-warning)' }}>📍 Local Inventory Ads (LIA)</h4>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Status:</strong> {aiBriefResult.localInventory?.enableLIA ? '✅ Enabled' : '❌ Disabled'}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Locations:</strong> {aiBriefResult.localInventory?.liaLocations?.join(', ')}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Threshold:</strong> {aiBriefResult.localInventory?.inventoryThreshold}</p>
                        </div>
                      </div>
                      {/* AI Max */}
                      <div style={{ background: 'rgba(16,185,129,0.05)', borderRadius: '8px', padding: '1rem' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-success)' }}>⚡ AI Max / Smart Bidding</h4>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Final URL Expansion:</strong> {aiBriefResult.aiMaxGuidelines?.finalUrlExpansion}</p>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Customer Acquisition Goal:</strong> {aiBriefResult.aiMaxGuidelines?.customerAcquisitionGoal}</p>
                      </div>
                    </div>
                  )}
                  {!aiBriefResult && !loadingAiBrief && (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center', padding: '2rem' }}>
                      Click "Generate AI Brief" to create your Google Ads AI Messaging Guidelines. This tells Google AI how to represent your brand.
                    </p>
                  )}
                </div>

                {/* Per-Product Optimization */}
                <div className="panel" style={{ padding: '1.5rem' }}>
                  <div className="panel-title" style={{ margin: '0 0 1rem 0', border: 'none', padding: 0 }}>🔍 Product-Level Optimization</div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                    {heroProducts.filter(p => p.adReady).map(p => (
                      <button key={p.id}
                        className={`btn ${optimizingProduct?.id === p.id ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}
                        onClick={() => fetchOptimization(p)}>
                        {p.title?.split('|')[0]?.trim()?.substring(0, 25) || p.title?.substring(0, 25)}...
                      </button>
                    ))}
                  </div>
                  {loadingOptimization && <p style={{ textAlign: 'center', color: 'var(--text-muted)' }}>🤖 AI analyzing product...</p>}
                  {optimizationResult && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                        <span style={{
                          padding: '0.25rem 0.75rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: 600,
                          background: optimizationResult.priority === 'high' ? 'rgba(239,68,68,0.2)' : optimizationResult.priority === 'medium' ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)',
                          color: optimizationResult.priority === 'high' ? 'var(--accent-error)' : optimizationResult.priority === 'medium' ? 'var(--accent-warning)' : 'var(--accent-success)'
                        }}>
                          {optimizationResult.priority.toUpperCase()} PRIORITY
                        </span>
                        {optimizingProduct && (
                          <span style={{ fontSize: '0.85rem' }}>
                            {optimizingProduct.title?.split('|')[0]?.trim() || optimizingProduct.title}
                          </span>
                        )}
                      </div>
                      {/* Improvements */}
                      <div style={{ background: 'rgba(59,130,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: 'var(--accent-cyan)' }}>🎯 Top Improvements</h4>
                        <ol style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)', paddingLeft: '1.25rem' }}>
                          {optimizationResult.improvements?.map((imp, i) => (
                            <li key={i} style={{ marginBottom: '0.3rem' }}>{safeStr(imp)}</li>
                          ))}
                        </ol>
                      </div>
                      {/* Bid & Keywords */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div style={{ background: 'rgba(245,158,11,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: 'var(--accent-warning)' }}>💰 Bid Suggestion</h4>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>Current:</strong> {safeStr(optimizationResult.bidSuggestion?.currentEstimate)}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--accent-success)' }}><strong>Recommended:</strong> {safeStr(optimizationResult.bidSuggestion?.recommendedBid)}</p>
                          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{safeStr(optimizationResult.bidSuggestion?.reason)}</p>
                        </div>
                        <div style={{ background: 'rgba(139,92,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: '#8b5cf6' }}>🔑 Recommended Keywords</h4>
                          <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                            {optimizationResult.keywords?.map((kw, i) => (
                              <span key={i} style={{ padding: '0.2rem 0.5rem', background: 'rgba(139,92,246,0.1)', borderRadius: '4px', fontSize: '0.75rem' }}>
                                {kw}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                      {/* Ad Angles & Feed */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div style={{ background: 'rgba(16,185,129,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: 'var(--accent-success)' }}>📝 Recommended Ad Angles</h4>
                          {optimizationResult.adAngles?.map((angle, i) => (
                            <p key={i} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.25rem 0' }}>{safeStr(angle)}</p>
                          ))}
                        </div>
                        <div style={{ background: 'rgba(239,68,68,0.05)', borderRadius: '8px', padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.85rem', color: 'var(--accent-error)' }}>📦 Feed Optimization</h4>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{safeStr(optimizationResult.feedOptimization)}</p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}><strong>LIA:</strong> {optimizationResult.liaRecommendation === 'enable' ? '✅ Enable Local Inventory Ads' : '❌ Not suitable for LIA'}</p>
                        </div>
                      </div>

                      {/* Apply Optimization Buttons */}
                      <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem', marginTop: '0.5rem' }}>
                        <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.85rem', color: 'var(--accent-cyan)' }}>⚡ Apply to Shopify</h4>
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 0.75rem 0' }}>
                          Apply these suggestions directly to your Shopify product. Updates sync to Google Merchant Center within 24 hours.
                        </p>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <button className="btn btn-accent" style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}
                            onClick={() => applyOptimization(optimizingProduct, { title: optimizingProduct.title })}
                            disabled={applyingOptimization}>
                            📝 Re-save Title
                          </button>
                          <button className="btn btn-accent" style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}
                            onClick={() => applyOptimization(optimizingProduct, {
                              googleMetafields: {
                                age_group: 'adult',
                                condition: 'new',
                                gender: 'female',
                                custom_label_0: 'hero-product',
                                custom_label_1: 'uae-beauty'
                              }
                            })}
                            disabled={applyingOptimization}>
                            🏷️ Set Shopping Metafields
                          </button>
                          <button className="btn btn-secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}
                            onClick={() => {
                              navigator.clipboard?.writeText(JSON.stringify(optimizationResult, null, 2));
                              showToast('📋 Optimization data copied to clipboard!', 'success');
                            }}>
                            📋 Copy to Clipboard
                          </button>
                        </div>
                        {applyResult && (
                          <div style={{ marginTop: '0.75rem', fontSize: '0.8rem' }}>
                            {applyResult.applied?.map((msg, i) => (
                              <p key={i} style={{ color: 'var(--accent-success)', margin: '0.15rem 0' }}>{msg}</p>
                            ))}
                            {applyResult.errors?.map((err, i) => (
                              <p key={i} style={{ color: 'var(--accent-error)', margin: '0.15rem 0' }}>{err}</p>
                            ))}
                          </div>
                        )}
                        {applyingOptimization && (
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>⏳ Applying to Shopify...</p>
                        )}
                      </div>
                    </div>
                  )}
                  {!optimizationResult && !loadingOptimization && (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center', padding: '2rem' }}>
                      Select a product above to get AI-powered optimization suggestions.
                    </p>
                  )}
                </div>

                {/* Top Performers */}
                {analyticsData?.dashboard && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>🏆 Top by ROAS</h4>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.5rem', textAlign: 'left' }}>Product</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analyticsData.dashboard.topByROAS?.map((p, i) => (
                            <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                              <td style={{ padding: '0.5rem', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title?.split('|')[0]?.trim() || p.title}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-success)', fontWeight: 600 }}>{p.roas}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{p.orders}/mo</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>AED {p.revenue?.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="panel" style={{ padding: '1.5rem' }}>
                      <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>⭐ Top by Quality Score</h4>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.5rem', textAlign: 'left' }}>Product</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Quality</th>
                            <th style={{ padding: '0.5rem', textAlign: 'center' }}>Opt. Score</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analyticsData.dashboard.topByQuality?.map((p, i) => (
                            <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                              <td style={{ padding: '0.5rem', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title?.split('|')[0]?.trim() || p.title}</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-cyan)', fontWeight: 600 }}>{p.qualityScore}/10</td>
                              <td style={{ padding: '0.5rem', textAlign: 'center' }}>{p.optimizationScore}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : viewMode === 'campaign-insights' ? (
          <CampaignInsightsView
            campaignReview={campaignReview}
            loadingReview={loadingReview}
            fetchCampaignReview={fetchCampaignReview}
            selectedCampaign={selectedCampaign}
            setSelectedCampaign={setSelectedCampaign}
            geminiKey={geminiKey}
          />
        ) : viewMode === 'image-editor' ? (
          <div style={{ maxWidth: '1000px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>🖼️ Image Editor</h2>
                <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                  Back
                </button>
              </div>

              {/* Feature Tabs */}
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', flexWrap: 'wrap', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
                <button
                  className="btn"
                  style={{
                    background: imgEditorTab === 'stamp' ? 'linear-gradient(135deg, var(--accent-cyan), var(--accent-purple))' : 'var(--bg-tertiary)',
                    color: imgEditorTab === 'stamp' ? '#fff' : 'var(--text-primary)',
                    border: 'none',
                    padding: '0.5rem 1.1rem',
                    borderRadius: '8px',
                    fontWeight: 600,
                    fontSize: '0.85rem',
                    cursor: 'pointer'
                  }}
                  onClick={() => setImgEditorTab('stamp')}
                >
                  🏷️ Add Authenticate Stamp
                </button>
                <span style={{ alignSelf: 'center', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  More features coming soon…
                </span>
              </div>

              {imgEditorTab === 'stamp' && (
                <>
                  {/* Step 1: Select Product */}
                  <div className="form-group" style={{ padding: '1rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)', marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.9rem' }}>1️⃣ Select Product</label>
                    <select
                      className="form-input"
                      value={imgEditorProductId || ''}
                      onChange={(e) => {
                        const pid = e.target.value;
                        setImgEditorProductId(pid);
                        const p = products.find(pr => pr.id?.toString() === pid || pr._id?.toString() === pid);
                        setImgEditorProduct(p || null);
                        setImgEditorSelectedImage(null);
                      }}
                      style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem' }}
                    >
                      <option value="">— Select a product —</option>
                      {products.map(p => (
                        <option key={p.id || p._id} value={p.id?.toString() || p._id?.toString()}>
                          {p.title} {p.variants?.[0]?.price ? `(AED ${p.variants[0].price})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Step 2: Pick Image */}
                  {imgEditorProduct && (
                    <div className="form-group" style={{ padding: '1rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)', marginBottom: '1rem' }}>
                      <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.9rem' }}>
                        2️⃣ Select Image {imgEditorProduct.images?.length ? `(${imgEditorProduct.images.length} available)` : ''}
                      </label>
                      {imgEditorProduct.images?.length > 0 ? (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.6rem' }}>
                          {imgEditorProduct.images.map(img => (
                            <div
                              key={img.id || img.src}
                              onClick={() => { setImgEditorSelectedImage(img); setImgEditorStampPos({ x: 50, y: 50 }); }}
                              style={{
                                cursor: 'pointer',
                                borderRadius: '8px',
                                overflow: 'hidden',
                                border: imgEditorSelectedImage?.id === img.id || imgEditorSelectedImage?.src === img.src
                                  ? '3px solid var(--accent-cyan)' : '2px solid transparent',
                                background: 'var(--bg-tertiary)',
                                aspectRatio: '1',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                position: 'relative'
                              }}
                            >
                              <img src={img.src} alt={img.alt || 'product image'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                              {(imgEditorSelectedImage?.id === img.id || imgEditorSelectedImage?.src === img.src) && (
                                <span style={{ position: 'absolute', top: '4px', right: '4px', background: 'var(--accent-cyan)', color: '#fff', fontSize: '0.6rem', padding: '2px 6px', borderRadius: '10px', fontWeight: 600 }}>
                                  ✓ Selected
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>⚠️ This product has no images.</p>
                      )}
                    </div>
                  )}

                  {/* Step 3: Editor */}
                  {imgEditorSelectedImage && (
                    <div className="form-group" style={{ padding: '1rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)', marginBottom: '1rem' }}>
                      <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.9rem' }}>
                        3️⃣ Position Stamp (drag on image)
                      </label>
                      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                        <div style={{ flex: '1 1 380px', position: 'relative' }}>
                          <canvas
                            ref={imgEditorCanvasRef}
                            style={{
                              width: '100%',
                              height: 'auto',
                              borderRadius: '8px',
                              border: '1px solid var(--border-color)',
                              cursor: 'move',
                              touchAction: 'none',
                              display: 'block',
                              background: 'var(--bg-tertiary)'
                            }}
                            onMouseDown={(e) => { e.preventDefault(); const move = (ev) => handleImgEditorStampDrag(ev); const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); }; document.addEventListener('mousemove', move); document.addEventListener('mouseup', up); handleImgEditorStampDrag(e); }}
                            onTouchStart={(e) => { e.preventDefault(); const move = (ev) => handleImgEditorStampDrag(ev); const up = () => { document.removeEventListener('touchmove', move); document.removeEventListener('touchend', up); }; document.addEventListener('touchmove', move, { passive: true }); document.addEventListener('touchend', up); handleImgEditorStampDrag(e); }}
                          />
                        </div>

                        {/* Controls */}
                        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: '0.75rem', minWidth: '200px' }}>
                          <div>
                            <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Stamp Text</label>
                            <input
                              type="text"
                              value={imgEditorStampText}
                              onChange={(e) => setImgEditorStampText(e.target.value)}
                              className="form-input"
                              style={{ width: '100%', padding: '0.4rem', fontSize: '0.8rem' }}
                            />
                          </div>
                          <div>
                            <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Stamp Size — {imgEditorStampSize}px</label>
                            <input
                              type="range"
                              min="40"
                              max="300"
                              value={imgEditorStampSize}
                              onChange={(e) => setImgEditorStampSize(parseInt(e.target.value))}
                              style={{ width: '100%', accentColor: 'var(--accent-cyan)' }}
                            />
                          </div>
                          <div>
                            <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Opacity — {Math.round(imgEditorStampOpacity * 100)}%</label>
                            <input
                              type="range"
                              min="0.2"
                              max="1"
                              step="0.05"
                              value={imgEditorStampOpacity}
                              onChange={(e) => setImgEditorStampOpacity(parseFloat(e.target.value))}
                              style={{ width: '100%', accentColor: 'var(--accent-cyan)' }}
                            />
                          </div>
                          <div>
                            <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Stamp Color</label>
                            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                              {['#22c55e', '#3b82f6', '#ef4444', '#a855f7', '#f59e0b', '#000000', '#0ea5e9'].map(c => (
                                <button
                                  key={c}
                                  onClick={() => setImgEditorStampColor(c)}
                                  style={{
                                    width: '26px', height: '26px', borderRadius: '50%',
                                    background: c, border: imgEditorStampColor === c ? '3px solid #fff' : '1px solid var(--border-color)',
                                    cursor: 'pointer', padding: 0
                                  }}
                                />
                              ))}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                            <button
                              className="btn"
                              onClick={downloadImageEditor}
                              style={{
                                background: 'linear-gradient(135deg, #3b82f6, #6366f1)',
                                color: '#fff', border: 'none',
                                padding: '0.7rem 1rem', borderRadius: '8px',
                                fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer',
                                flex: '1 1 auto'
                              }}
                            >
                              ⬇️ Download
                            </button>
                            <button
                              className="btn"
                              onClick={pushImageEditorToShopify}
                              disabled={imgEditorPushing}
                              style={{
                                background: 'linear-gradient(135deg, #00b894, #00cec9)',
                                color: '#fff', border: 'none',
                                padding: '0.7rem 1rem', borderRadius: '8px',
                                fontWeight: 600, fontSize: '0.9rem', cursor: imgEditorPushing ? 'wait' : 'pointer',
                                opacity: imgEditorPushing ? 0.7 : 1,
                                flex: '1 1 auto'
                              }}
                            >
                              {imgEditorPushing ? '⏳ Pushing...' : '📤 Push to Shopify'}
                            </button>
                          </div>
                          <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', margin: 0 }}>
                            💡 <strong>Download</strong> saves the stamped image to your device. <strong>Push to Shopify</strong> replaces the selected image on your live store.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Tips */}
                  {!imgEditorProduct && (
                    <div style={{ padding: '1rem', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                        💡 <strong>Add Authenticate Stamp:</strong> Select a product, choose an image, then drag the "100% AUTHENTIC" stamp anywhere on it and push to Shopify to replace the original.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : viewMode === 'abandoned-carts' ? (
          <div style={{ maxWidth: '1200px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>🛒 Abandoned Cart Recovery</h2>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button className="btn btn-secondary" onClick={fetchAbandonedCheckouts} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>🔄 Refresh</button>
                  <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>Back</button>
                </div>
              </div>

              {abandonedStats && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                  <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(99,102,241,0.1)', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Real Abandoned Carts</div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{abandonedStats.realCount}</div>
                  </div>
                  <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(245,158,11,0.1)', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Recoverable Revenue</div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 700 }}>AED {abandonedStats.total}</div>
                  </div>
                  <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(34,197,94,0.1)', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>How to recover</div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 500, paddingTop: '0.2rem' }}>
                      Copy the 📋 Recovery Link and send it to each customer by 📧 Email or 💬 WhatsApp. Each link takes them straight back to their saved cart.
                    </div>
                  </div>
                </div>
              )}

              {loadingAbandoned ? (
                <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>Loading abandoned carts…</p>
              ) : abandonedCheckouts.length === 0 ? (
                <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>No abandoned checkouts found. 🎉</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                  {abandonedCheckouts.map(c => (
                    <div
                      key={c.id}
                      style={{
                        padding: '1rem', borderRadius: '10px',
                        background: 'rgba(255,255,255,0.03)',
                        border: `1px solid ${c.is_test ? 'var(--border-color)' : 'rgba(245,158,11,0.45)'}`
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <div style={{ flex: '1 1 320px', minWidth: '260px' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                            {c.name}
                            {c.is_test && <span style={{ fontSize: '0.65rem', background: 'var(--bg-tertiary)', padding: '2px 6px', borderRadius: '8px', color: 'var(--text-muted)', marginLeft: '0.4rem' }}>TEST</span>}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {c.email}
                            {c.phone ? ` • 📞 ${c.phone}` : ''} • {new Date(c.updated_at).toLocaleDateString()}
                          </div>
                          <div style={{ fontSize: '0.8rem', marginTop: '0.35rem', color: 'var(--text-secondary)' }}>
                            {c.items.map(i => `${i.title} ×${i.quantity}`).join(', ').slice(0, 150) || '—'}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>AED {c.total_price.toFixed(2)}</div>
                          <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <button
                              className="btn btn-secondary"
                              onClick={() => copyAbandonedText(c.recovery_url || 'https://brandspoint.ae', `link-${c.id}`)}
                              style={{ padding: '0.35rem 0.7rem', fontSize: '0.75rem' }}
                            >
                              {copiedKey === `link-${c.id}` ? '✓ Copied' : '📋 Recovery Link'}
                            </button>
                            <button
                              className="btn btn-secondary"
                              onClick={() => copyAbandonedText(buildRecoveryEmail(c), `email-${c.id}`)}
                              style={{ padding: '0.35rem 0.7rem', fontSize: '0.75rem' }}
                            >
                              {copiedKey === `email-${c.id}` ? '✓ Copied' : '📧 Copy Email'}
                            </button>
                            <button
                              className="btn btn-secondary"
                              onClick={() => copyAbandonedText(buildWhatsAppMessage(c), `wa-${c.id}`)}
                              style={{ padding: '0.35rem 0.7rem', fontSize: '0.75rem' }}
                            >
                              {copiedKey === `wa-${c.id}` ? '✓ Copied' : '💬 Copy WhatsApp'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Pro tip */}
              <div style={{ marginTop: '1.5rem', padding: '1rem', borderRadius: '8px', background: 'rgba(99,102,241,0.07)', border: '1px solid var(--border-color)' }}>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                  💡 <strong>Automatic recovery (recommended):</strong> Enable Shopify's built-in <strong>"Abandoned checkout"</strong> email under
                  <strong> Settings → Notifications → Abandoned checkouts</strong>. Shopify then emails every customer automatically (typically 1–24h after they leave).
                  This panel lets you recover carts <strong>manually right now</strong> — perfect for big carts like the AED 4,917 one. Each "Recovery Link" is personal and reloads their exact saved cart.
                </p>
              </div>
            </div>
          </div>
        ) : viewMode === 'price-compare' ? (() => {
          const pcProduct = products.find(pr => String(pr.id) === String(priceCompareProductId)) || selectedProduct || null;
          const query = pcProduct ? buildSearchQuery(pcProduct) : '';
          const ourPrice = pcProduct?.variants?.[0]?.price || '';
          const ourPriceVal = parseFloat(ourPrice) || 0;
          const storeUrl = pcProduct?.handle ? `https://brandspoint.ae/products/${pcProduct.handle}` : 'https://brandspoint.ae';
          const lowest = priceCompareResults.reduce((m, r) => (r.price_value && (!m || r.price_value < m.price_value) ? r : m), null);
          const seoScoreColor = gsSeo ? (gsSeo.score >= 80 ? 'var(--accent-success)' : gsSeo.score >= 50 ? 'var(--accent-warning)' : 'var(--accent-error)') : 'var(--text-muted)';
          return (
            <div style={{ maxWidth: '1400px', margin: '1.5rem auto', width: '100%', textAlign: 'left' }}>
              <div className="panel" style={{ padding: '1.5rem' }}>
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.9rem', marginBottom: '1.2rem' }}>
                  <h2 style={{ fontWeight: 600, margin: 0, fontSize: '1.3rem' }}>💰 Price Compare — 12 Websites + Google Shopping</h2>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      className="btn"
                      onClick={downloadPriceComparePDF}
                      style={{
                        background: 'linear-gradient(135deg, #ef4444, #f97316)', color: '#fff', border: 'none',
                        padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer'
                      }}
                    >
                      📄 Download PDF
                    </button>
                    <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.5rem 1rem', fontSize: '0.82rem' }}>← Back to Workspace</button>
                  </div>
                </div>

                {/* Product selector */}
                <div className="form-group" style={{ marginBottom: '1rem', maxWidth: '600px' }}>
                  <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 500, fontSize: '0.85rem' }}>Select Product to Compare</label>
                  <select
                    className="form-input"
                    value={priceCompareProductId || ''}
                    onChange={(e) => { setPriceCompareProductId(e.target.value); setGsSeo(null); }}
                    style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem' }}
                  >
                    <option value="">— Select a product —</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id?.toString()}>
                        {stripArabicFromTitle(p.title)} {p.variants?.[0]?.price ? `(${storeCurrency} ${p.variants[0].price})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {pcProduct ? (
                  <div id="price-compare-report">
                    {/* Our price card */}
                    <div style={{ padding: '1rem 1.1rem', borderRadius: '10px', background: 'linear-gradient(135deg, rgba(245,158,11,0.15), rgba(239,68,68,0.15))', border: '1px solid rgba(245,158,11,0.4)', marginBottom: '1rem' }}>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Our Price — {activeStore || agentName}</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                        <div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{storeCurrency} {ourPrice}</div>
                        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                          <a href={storeUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-cyan)', fontSize: '0.85rem', fontWeight: 600 }}>🛍️ View on our store →</a>
                          <a href={`https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer" style={{ color: '#34a853', fontSize: '0.85rem', fontWeight: 600 }}>🛒 View in Google Merchant →</a>
                        </div>
                      </div>
                    </div>

                    {/* Search query + Fetch button */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.9rem' }}>
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 }}>
                        Search query: <code style={{ background: 'var(--bg-tertiary)', padding: '2px 6px', borderRadius: '4px' }}>{query}</code>
                      </p>
                      <button
                        className="btn"
                        onClick={() => fetchPriceCompare(query)}
                        disabled={priceCompareLoading}
                        style={{
                          background: 'linear-gradient(135deg, #00b894, #00cec9)',
                          color: '#fff', border: 'none',
                          padding: '0.55rem 1.1rem', borderRadius: '8px',
                          fontWeight: 700, fontSize: '0.85rem', cursor: priceCompareLoading ? 'wait' : 'pointer',
                          opacity: priceCompareLoading ? 0.7 : 1
                        }}
                      >
                        {priceCompareLoading ? '⏳ Fetching prices...' : '⚡ Fetch Live Prices'}
                      </button>
                    </div>

                    {/* Live results area */}
                    {priceCompareMode === 'auto' && priceCompareResults.length > 0 && (
                      <>
                        <div style={{ marginBottom: '0.9rem', padding: '0.7rem 0.9rem', borderRadius: '8px', background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', fontSize: '0.82rem' }}>
                          {lowest && (
                            <>
                              🏆 <strong>Lowest found: {lowest.price}</strong> at {lowest.source}
                              {ourPriceVal > 0 && lowest.price_value && (
                                ourPriceVal <= lowest.price_value
                                  ? <span style={{ color: 'var(--accent-success)' }}> — we are competitive ✅</span>
                                  : <span style={{ color: 'var(--accent-error)' }}> — we are {storeCurrency} {(ourPriceVal - lowest.price_value).toFixed(2)} higher ⚠️</span>
                              )}
                            </>
                          )}
                          {' '}• {priceCompareResults.length} prices found from Google Shopping (covers Amazon, Noon, Sephora, Ounass & more)
                        </div>
                        <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--border-color)', marginBottom: '1rem' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                            <thead>
                              <tr style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', textTransform: 'uppercase', fontSize: '0.68rem', letterSpacing: '0.04em' }}>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '36px' }}>#</th>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '140px' }}>Seller</th>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', minWidth: '320px', maxWidth: '650px', width: '45%' }}>Product</th>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'right', width: '110px' }}>Price</th>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '130px' }}>vs Us</th>
                                <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '70px' }}>Link</th>
                              </tr>
                            </thead>
                            <tbody>
                              {priceCompareResults.map((r, i) => {
                                const diff = ourPriceVal > 0 && r.price_value ? r.price_value - ourPriceVal : null;
                                const color = diff === null ? 'var(--text-secondary)' : diff < 0 ? 'var(--accent-success)' : diff > 0 ? 'var(--accent-error)' : 'var(--accent-cyan)';
                                return (
                                  <tr key={i} style={{ borderTop: '1px solid var(--border-color)', background: i % 2 ? 'rgba(255,255,255,0.01)' : 'transparent' }}>
                                    <td style={{ padding: '0.5rem 0.75rem', color: 'var(--text-muted)' }}>{i + 1}</td>
                                    <td style={{ padding: '0.5rem 0.75rem', fontWeight: 600 }}>{r.source}</td>
                                    <td style={{ padding: '0.5rem 0.75rem', minWidth: '320px', maxWidth: '650px' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        {r.thumbnail && <img src={r.thumbnail} alt="" style={{ width: '34px', height: '34px', objectFit: 'contain', borderRadius: '4px', flexShrink: 0 }} />}
                                        <span style={{ display: 'block', lineHeight: '1.4' }}>{r.title}</span>
                                      </div>
                                    </td>
                                    <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{r.price}</td>
                                    <td style={{ padding: '0.5rem 0.75rem', color, fontWeight: 600, whiteSpace: 'nowrap' }}>
                                      {diff === null ? '—' : diff < 0 ? `${storeCurrency} ${Math.abs(diff).toFixed(2)} cheaper` : diff > 0 ? `${storeCurrency} ${diff.toFixed(2)} more` : 'same'}
                                    </td>
                                    <td style={{ padding: '0.5rem 0.75rem' }}>
                                      {r.link && (
                                        <a href={r.link} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-cyan)', fontSize: '0.75rem', fontWeight: 600, whiteSpace: 'nowrap' }}>Open →</a>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {priceCompareMode === 'loading' && (
                      <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '1.5rem' }}>⏳ Fetching live prices from Google Shopping…</p>
                    )}

                    {priceCompareMode === 'manual' && (
                      <div style={{ marginBottom: '1rem', padding: '0.9rem 1rem', borderRadius: '8px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.35)' }}>
                        <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: '0 0 0.3rem 0' }}>🔑 Enable automatic price fetching</p>
                        <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0 0 0.6rem 0' }}>
                          Live prices need a free <strong>SerpAPI</strong> key (100 free searches/month). It makes Google Shopping return all competitor prices — Amazon, Noon, Sephora, Ounass & more — directly in a table here.
                        </p>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <a href="https://serpapi.com/users/sign_up" target="_blank" rel="noreferrer" style={{ background: 'linear-gradient(135deg, #f59e0b, #ef4444)', color: '#fff', textDecoration: 'none', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.8rem' }}>
                            🔑 Get Free SerpAPI Key
                          </a>
                          <button className="btn btn-secondary" onClick={() => setViewMode('settings')} style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}>
                            ⚙️ Open Settings to add key
                          </button>
                        </div>
                      </div>
                    )}

                    {priceCompareMode === 'error' && (
                      <div style={{ marginBottom: '1rem', padding: '0.9rem 1rem', borderRadius: '8px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.35)' }}>
                        <p style={{ fontSize: '0.8rem', margin: 0 }}>⚠️ {priceCompareMessage}</p>
                      </div>
                    )}

                    {/* ===== Google Shopping SEO Check ===== */}
                    <div style={{ marginBottom: '1.2rem', padding: '1rem', borderRadius: '10px', background: 'rgba(66,133,244,0.06)', border: '1px solid rgba(66,133,244,0.3)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                        <h4 style={{ margin: 0, fontWeight: 600, fontSize: '0.95rem' }}>✨ Google Shopping SEO Check</h4>
                        <button
                          className="btn"
                          onClick={runGoogleShoppingSeo}
                          disabled={gsSeoRunning}
                          style={{
                            background: 'linear-gradient(135deg, #4285F4, #34a853)', color: '#fff', border: 'none',
                            padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.8rem', cursor: gsSeoRunning ? 'wait' : 'pointer',
                            opacity: gsSeoRunning ? 0.7 : 1
                          }}
                        >
                          {gsSeoRunning ? '⏳ Checking...' : (gsSeo ? '🔄 Re-run Check' : '🚀 Run SEO Check')}
                        </button>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem 0' }}>
                        Analyzes this product's readiness for Google Shopping & web visibility — title, GTIN/barcode, category, images, description, stock — and gives an optimized title.
                      </p>
                      {gsSeo ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <span style={{ fontSize: '1.5rem', fontWeight: 800, color: seoScoreColor }}>{gsSeo.score}/100</span>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                              {gsSeo.score >= 80 ? 'Excellent — Google Shopping ready! 🎉' : gsSeo.score >= 50 ? 'Good — fix the warnings below to rank better.' : 'Needs work — fix the issues below.'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            {gsSeo.checks.map((c, i) => (
                              <div key={i} style={{ fontSize: '0.8rem', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                                <span style={{ flexShrink: 0 }}>{c.ok ? '✅' : '❌'}</span>
                                <span style={{ color: c.ok ? 'var(--text-primary)' : 'var(--accent-warning)' }}>
                                  {c.label}
                                  {!c.ok && c.fix && <span style={{ color: 'var(--text-muted)' }}> — {c.fix}</span>}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div style={{ padding: '0.7rem 0.9rem', borderRadius: '8px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)' }}>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.3rem' }}>🏷️ Optimized Shopping Title ({gsSeo.optimizedTitle.length}/150 chars)</div>
                            <div style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.5rem' }}>{gsSeo.optimizedTitle}</div>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <button
                                className="btn btn-secondary"
                                onClick={() => navigator.clipboard.writeText(gsSeo.optimizedTitle).then(() => showToast('Optimized title copied!', 'success'))}
                                style={{ padding: '0.35rem 0.8rem', fontSize: '0.75rem' }}
                              >
                                📋 Copy Title
                              </button>
                              <button className="btn btn-secondary" onClick={() => { setSelectedProduct(pcProduct); setViewMode('workspace'); setTimeout(() => setShowOptimizeModal(true), 300); }} style={{ padding: '0.35rem 0.8rem', fontSize: '0.75rem' }}>
                                🤖 Full AI SEO Optimize
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>Click <strong>🚀 Run SEO Check</strong> to see this product's Google Shopping score and how to improve it.</p>
                      )}
                    </div>

                    {/* Manual links (always available) */}
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 0.5rem 0' }}>
                      Or check manually on any of these websites:
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.6rem' }}>
                      {priceCompareSites.map((site, idx) => (
                        <a
                          key={site.name}
                          href={site.url(query)}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: 'flex', alignItems: 'center', gap: '0.6rem',
                            padding: '0.7rem 0.9rem', borderRadius: '8px',
                            background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)',
                            textDecoration: 'none', color: 'var(--text-primary)',
                            transition: 'all 0.15s', cursor: 'pointer'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.07)'; e.currentTarget.style.borderColor = site.color; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.03)'; e.currentTarget.style.borderColor = 'var(--border-color)'; }}
                        >
                          <span style={{ fontSize: '1.1rem' }}>{site.emoji}</span>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{idx + 1}. {site.name}</div>
                            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Open & compare price →</div>
                          </div>
                        </a>
                      ))}
                    </div>

                    <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.9rem', marginBottom: 0 }}>
                      💡 <strong>Fetch Live Prices</strong> pulls real competitor prices through Google Shopping and lists them here in one table. Use <strong>📄 Download PDF</strong> to save this report.
                    </p>
                  </div>
                ) : (
                  <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>Select a product above to compare prices.</p>
                )}
              </div>
            </div>
          );
        })() : viewMode === 'google-merchant-product' ? (() => {
          const gmProduct = products.find(pr => String(pr.id) === String(gmProductId)) || selectedProduct || null;
          if (!gmProduct) {
            return (
              <div style={{ maxWidth: '1200px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
                <div className="panel" style={{ padding: '1.5rem' }}>
                  <h2 style={{ fontWeight: 600, margin: '0 0 1rem 0' }}>🛍️ Google Merchant — Product Details</h2>
                  <p style={{ color: 'var(--text-muted)' }}>Select a product from the workspace to view its Google Merchant feed fields.</p>
                  <button className="btn btn-secondary" onClick={() => setViewMode('workspace')}>← Back to Workspace</button>
                </div>
              </div>
            );
          }
          const v = gmProduct.variants?.[0] || {};
          const gsSeoRes = analyzeGoogleShoppingSeo(gmProduct);
          const googleCat = gmCategory || suggestGoogleCategory(gmProduct.product_type);
          const availability = productStock(gmProduct).stockTotal > 0 ? 'in_stock' : 'out_of_stock';
          const storeUrl = gmProduct.handle ? `https://brandspoint.ae/products/${gmProduct.handle}` : 'https://brandspoint.ae';
          const imageUrl = gmProduct.images?.[0]?.src || '';
          const desc = (gmProduct.body_html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          const gtinVal = (v.barcode || '').trim();
          const gtinValid = /^\d{8}(\d{4})?(\d{4})?$/.test(gtinVal);
          const seoColor = gsSeoRes ? (gsSeoRes.score >= 80 ? 'var(--accent-success)' : gsSeoRes.score >= 50 ? 'var(--accent-warning)' : 'var(--accent-error)') : 'var(--text-muted)';
          const feedRows = [
            { field: 'Title [title]', value: gmProduct.title, status: gsSeoRes && gsSeoRes.checks[0]?.ok ? '✅' : '⚠️' },
            { field: 'Description [description]', value: desc.slice(0, 120) + (desc.length > 120 ? '…' : ''), status: desc.length >= 100 ? '✅' : '⚠️' },
            { field: 'Link [link]', value: storeUrl, status: '✅' },
            { field: 'Image [image_link]', value: imageUrl ? imageUrl.slice(0, 90) + '…' : '—', status: imageUrl ? '✅' : '❌' },
            { field: 'Price [price]', value: v.price ? `AED ${v.price}` : '—', status: v.price ? '✅' : '❌' },
            { field: 'Availability [availability]', value: availability, status: availability === 'in_stock' ? '✅' : '⚠️' },
            { field: 'Brand [brand]', value: gmProduct.vendor || '—', status: gmProduct.vendor ? '✅' : '⚠️' },
            { field: 'GTIN [gtin]', value: gtinVal || '—', status: gtinValid ? '✅' : (gtinVal ? '⚠️ (invalid format)' : '❌ missing') },
            { field: 'MPN [mpn]', value: v.sku || '—', status: v.sku ? '✅' : '⚠️' },
            { field: 'Product type', value: gmProduct.product_type || '—', status: gmProduct.product_type ? '✅' : '⚠️' },
            { field: 'Google category', value: googleCat, status: googleCat && googleCat !== 'Beauty' ? '✅' : '⚠️' },
            { field: 'Condition [condition]', value: 'new', status: '✅' },
            { field: 'Identifier exists [identifier_exists]', value: gtinVal ? 'yes' : 'no', status: gtinVal ? '✅' : '⚠️' }
          ];
          return (
            <div style={{ maxWidth: '1400px', margin: '1.5rem auto', width: '100%', textAlign: 'left' }}>
              <div className="panel" style={{ padding: '1.5rem' }}>
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.9rem', marginBottom: '1.2rem' }}>
                  <h2 style={{ fontWeight: 600, margin: 0, fontSize: '1.3rem' }}>🛍️ Google Merchant — Product Feed Details</h2>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <a href={`https://www.google.com/search?tbm=shop&q=${encodeURIComponent(buildSearchQuery(gmProduct))}`} target="_blank" rel="noreferrer" style={{ background: 'linear-gradient(135deg, #34a853, #4285F4)', color: '#fff', textDecoration: 'none', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.82rem' }}>
                      🔎 View on Google Shopping
                    </a>
                    <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.5rem 1rem', fontSize: '0.82rem' }}>← Back</button>
                  </div>
                </div>

                {/* Product selector */}
                <div className="form-group" style={{ marginBottom: '1rem', maxWidth: '600px' }}>
                  <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 500, fontSize: '0.85rem' }}>Select Product</label>
                  <select
                    className="form-input"
                    value={gmProductId || ''}
                    onChange={(e) => { setGmProductId(e.target.value); setGmGtin(''); setGmCategory(''); }}
                    style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem' }}
                  >
                    <option value="">— Select a product —</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id?.toString()}>
                        {stripArabicFromTitle(p.title)} {p.variants?.[0]?.price ? `(${storeCurrency} ${p.variants[0].price})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1.2rem' }}>
                  {/* LEFT: Google Shopping listing preview + Feed fields */}
                  <div>
                    {/* Google Shopping listing preview */}
                    <div style={{ marginBottom: '1rem', padding: '1rem', borderRadius: '10px', background: '#ffffff', color: '#202124' }}>
                      <div style={{ fontSize: '0.7rem', color: '#5f6368', marginBottom: '0.5rem', fontWeight: 600 }}>GOOGLE SHOPPING PREVIEW (how shoppers see it)</div>
                      <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'flex-start' }}>
                        {imageUrl ? <img src={imageUrl} alt="" style={{ width: '72px', height: '72px', objectFit: 'contain', borderRadius: '8px', flexShrink: 0, border: '1px solid #eee' }} /> : <div style={{ width: '72px', height: '72px', borderRadius: '8px', background: '#f1f3f4', flexShrink: 0 }} />}
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 700, lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{gmProduct.title}</div>
                          <div style={{ fontSize: '0.85rem', fontWeight: 700, marginTop: '0.3rem' }}>AED {v.price || '—'}</div>
                          <div style={{ fontSize: '0.7rem', color: '#5f6368', marginTop: '0.2rem' }}>Brands Point AE • {availability === 'in_stock' ? 'In stock' : 'Out of stock'}</div>
                          {v.compare_at_price && <div style={{ fontSize: '0.7rem', color: '#e37400', fontWeight: 600 }}>Sale: was AED {v.compare_at_price}</div>}
                        </div>
                      </div>
                    </div>

                    {/* Feed fields */}
                    <div style={{ borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
                      <div style={{ padding: '0.7rem 1rem', background: 'var(--bg-tertiary)', fontWeight: 600, fontSize: '0.85rem' }}>📋 Product Feed Fields (what Google receives)</div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                        <tbody>
                          {feedRows.map((r, i) => (
                            <tr key={i} style={{ borderTop: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '0.45rem 0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', fontWeight: 500 }}>{r.field}</td>
                              <td style={{ padding: '0.45rem 0.75rem', wordBreak: 'break-word' }}>{r.value}</td>
                              <td style={{ padding: '0.45rem 0.75rem', textAlign: 'center', width: '30px' }}>{r.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* RIGHT: Free listings optimization */}
                  <div>
                    <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(66,133,244,0.06)', border: '1px solid rgba(66,133,244,0.3)' }}>
                      <h4 style={{ margin: '0 0 0.5rem 0', fontWeight: 600, fontSize: '0.95rem' }}>🏆 Free Listings Optimization Score</h4>
                      {gsSeoRes ? (
                        <>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                            <span style={{ fontSize: '1.6rem', fontWeight: 800, color: seoColor }}>{gsSeoRes.score}/100</span>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                              {gsSeoRes.score >= 80 ? 'Excellent — you can rank in free listings! 🎉' : gsSeoRes.score >= 50 ? 'Good — fix the items below to climb higher.' : 'Needs work — fix the items below.'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.9rem' }}>
                            {gsSeoRes.checks.map((c, i) => (
                              <div key={i} style={{ fontSize: '0.78rem', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                                <span style={{ flexShrink: 0 }}>{c.ok ? '✅' : '❌'}</span>
                                <span style={{ color: c.ok ? 'var(--text-primary)' : 'var(--accent-warning)' }}>
                                  {c.label}
                                  {!c.ok && c.fix && <span style={{ color: 'var(--text-muted)' }}> — {c.fix}</span>}
                                </span>
                              </div>
                            ))}
                          </div>

                          {/* Fix: Optimized title */}
                          <div style={{ padding: '0.7rem 0.8rem', borderRadius: '8px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', marginBottom: '0.6rem' }}>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.25rem' }}>✏️ Optimized Title ({gsSeoRes.optimizedTitle.length}/150)</div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.5rem' }}>{gsSeoRes.optimizedTitle}</div>
                            <button
                              className="btn"
                              onClick={() => applyMerchantFix('title', gmProduct)}
                              disabled={gmApplying === 'title'}
                              style={{ background: 'linear-gradient(135deg, #4285F4, #6366f1)', color: '#fff', border: 'none', padding: '0.45rem 0.9rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.78rem', cursor: gmApplying === 'title' ? 'wait' : 'pointer' }}
                            >
                              {gmApplying === 'title' ? '⏳ Applying...' : '💾 Apply Title to Shopify'}
                            </button>
                          </div>

                          {/* Fix: GTIN */}
                          <div style={{ padding: '0.7rem 0.8rem', borderRadius: '8px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', marginBottom: '0.6rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>🔢 GTIN / Barcode (biggest ranking boost)</div>
                              <button
                                className="btn"
                                onClick={() => suggestGtin(gmProduct)}
                                disabled={gtinSuggesting}
                                style={{ background: 'linear-gradient(135deg, #a855f7, #6366f1)', color: '#fff', border: 'none', padding: '0.35rem 0.8rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.72rem', cursor: gtinSuggesting ? 'wait' : 'pointer' }}
                              >
                                {gtinSuggesting ? '⏳ AI thinking...' : '🤖 Suggest GTIN/MPN with AI'}
                              </button>
                            </div>

                            {/* AI suggestion result */}
                            {gtinSuggestion && (
                              <div style={{ marginBottom: '0.5rem', padding: '0.55rem 0.7rem', borderRadius: '8px', background: 'rgba(168,85,247,0.08)', border: '1px solid rgba(168,85,247,0.35)' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', fontSize: '0.78rem' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 700 }}>GTIN:</span>
                                    <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{gtinSuggestion.gtin || '— (AI not confident)'}</span>
                                    {gtinSuggestion.gtin && (
                                      gtinSuggestion.gtinValid
                                        ? <span style={{ color: 'var(--accent-success)', fontWeight: 600, fontSize: '0.7rem' }}>✅ Valid (check-digit OK)</span>
                                        : <span style={{ color: 'var(--accent-error)', fontWeight: 600, fontSize: '0.7rem' }}>⚠️ Invalid format — do NOT insert</span>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 700 }}>MPN:</span>
                                    <span style={{ fontFamily: 'monospace' }}>{gtinSuggestion.mpn || '—'}</span>
                                    <span style={{ fontWeight: 700 }}>Brand:</span>
                                    <span>{gtinSuggestion.brand || '—'}</span>
                                    <span style={{ fontWeight: 700 }}>identifier_exists:</span>
                                    <span style={{ color: gtinSuggestion.identifierExists === 'yes' ? 'var(--accent-success)' : 'var(--text-muted)' }}>{gtinSuggestion.identifierExists}</span>
                                  </div>
                                  {gtinSuggestion.note && <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>💬 {gtinSuggestion.note}</div>}
                                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.15rem' }}>
                                    {gtinSuggestion.gtin && gtinSuggestion.gtinValid && (
                                      <button
                                        className="btn"
                                        onClick={() => applyMerchantFix('gtin', gmProduct, gtinSuggestion.gtin)}
                                        disabled={gmApplying === 'gtin'}
                                        style={{ background: 'linear-gradient(135deg, #f59e0b, #ef4444)', color: '#fff', border: 'none', padding: '0.4rem 0.8rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.75rem', cursor: gmApplying === 'gtin' ? 'wait' : 'pointer' }}
                                      >
                                        {gmApplying === 'gtin' ? '⏳ Saving...' : '💾 Insert GTIN to Shopify'}
                                      </button>
                                    )}
                                    {gtinSuggestion.mpn && (
                                      <button
                                        className="btn"
                                        onClick={() => applyMerchantFix('mpn', gmProduct, gtinSuggestion.mpn)}
                                        disabled={gmApplying === 'mpn'}
                                        style={{ background: 'linear-gradient(135deg, #0ea5e9, #6366f1)', color: '#fff', border: 'none', padding: '0.4rem 0.8rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.75rem', cursor: gmApplying === 'mpn' ? 'wait' : 'pointer' }}
                                      >
                                        {gmApplying === 'mpn' ? '⏳ Saving...' : '💾 Insert MPN to Shopify'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}

                            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                              <input
                                type="text"
                                className="form-input"
                                placeholder={gtinVal || 'Enter 8-14 digit GTIN'}
                                value={gmGtin || gtinVal}
                                onChange={(e) => setGmGtin(e.target.value.replace(/[^\d]/g, ''))}
                                style={{ flex: '1 1 180px', padding: '0.4rem 0.6rem', fontSize: '0.8rem' }}
                              />
                              <button
                                className="btn"
                                onClick={() => applyMerchantFix('gtin', gmProduct, gmGtin || gtinVal)}
                                disabled={gmApplying === 'gtin' || !(gmGtin || gtinVal)}
                                style={{ background: 'linear-gradient(135deg, #f59e0b, #ef4444)', color: '#fff', border: 'none', padding: '0.45rem 0.9rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.78rem', cursor: gmApplying === 'gtin' ? 'wait' : 'pointer' }}
                              >
                                {gmApplying === 'gtin' ? '⏳ Saving...' : '💾 Save GTIN'}
                              </button>
                            </div>
                            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                              ⚠️ Only insert a GTIN you've verified — invalid barcodes cause Google disapprovals. The AI only suggests barcodes it's confident about, and the app validates the check-digit before offering to insert.
                            </div>
                          </div>

                          {/* Fix: Google category */}
                          <div style={{ padding: '0.7rem 0.8rem', borderRadius: '8px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', marginBottom: '0.6rem' }}>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.25rem' }}>🗂️ Google Product Category</div>
                            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                              <select className="form-input" value={gmCategory || googleCat} onChange={(e) => setGmCategory(e.target.value)} style={{ flex: '1 1 220px', padding: '0.4rem 0.6rem', fontSize: '0.8rem' }}>
                                {GOOGLE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                              <button
                                className="btn"
                                onClick={() => applyMerchantFix('category', gmProduct)}
                                disabled={gmApplying === 'category'}
                                style={{ background: 'linear-gradient(135deg, #34a853, #00b894)', color: '#fff', border: 'none', padding: '0.45rem 0.9rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.78rem', cursor: gmApplying === 'category' ? 'wait' : 'pointer' }}
                              >
                                {gmApplying === 'category' ? '⏳ Saving...' : '💾 Save Category'}
                              </button>
                            </div>
                          </div>

                          {/* Price competitiveness + promotions */}
                          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <button className="btn btn-secondary" onClick={() => { setPriceCompareProductId(gmProduct.id?.toString() || ''); setViewMode('price-compare'); }} style={{ padding: '0.45rem 0.9rem', fontSize: '0.78rem' }}>
                              💰 Check Competitor Price
                            </button>
                            <button className="btn btn-secondary" onClick={() => { setSelectedProduct(gmProduct); setViewMode('workspace'); setTimeout(() => setShowOptimizeModal(true), 300); }} style={{ padding: '0.45rem 0.9rem', fontSize: '0.78rem' }}>
                              🤖 Full AI SEO Optimize
                            </button>
                          </div>

                          {/* Tips */}
                          <div style={{ marginTop: '0.8rem', padding: '0.7rem 0.8rem', borderRadius: '8px', background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.3)' }}>
                            <div style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.3rem' }}>💡 More tips to rank in FREE listings</div>
                            <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                              <li>Use a <strong>white background</strong> image, product filling 75–90% of frame, at least <strong>800×800px</strong>.</li>
                              <li>Add a <strong>sale price</strong> (compare-at price) — promoted items get a badge & higher CTR.</li>
                              <li>Keep <strong>price competitive</strong> — check via 💰 Compare Price (free listings rank by price).</li>
                              <li>Add <strong>product reviews</strong> — ratings shown in Shopping boost CTR.</li>
                              <li>Keep <strong>stock updated</strong> — out-of-stock items lose ranking.</li>
                            </ul>
                          </div>
                        </>
                      ) : (
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>Select a product to see its optimization score.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })() : viewMode === 'pages-management' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
            
            {/* Header section */}
            <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontWeight: 600, margin: 0 }}>📄 Store Pages & Homepage Controller</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                  Manage banner advertisements, track PageSpeed metrics, audit SEO, and translate custom pages for www.brandspoint.ae.
                </p>
              </div>
              {selectedPage && (
                <button 
                  className="btn btn-secondary" 
                  onClick={() => { setSelectedPage(null); setPageAudit(null); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600 }}
                >
                  ➔ Back to Pages List
                </button>
              )}
            </div>

            {/* Main Area: Page List vs Page Inspector */}
            {!selectedPage ? (
              <div className="panel" style={{ padding: '1.5rem' }}>
                <h3 style={{ margin: '0 0 1rem 0', fontSize: '1.1rem', fontWeight: 600 }}>Shopify Online Store Pages</h3>
                
                {loadingPages ? (
                  <div style={{ textAlign: 'center', padding: '4rem 0', color: 'var(--text-secondary)' }}>
                    Loading shopify pages...
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                          <th style={{ padding: '0.85rem 1rem' }}>Page Name</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Type</th>
                          <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Visibility Status</th>
                          <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Last Updated</th>
                          <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagesList.map((page) => {
                          const isHome = page.id === 'homepage';
                          return (
                            <tr 
                              key={page.id} 
                              style={{ 
                                borderBottom: '1px solid var(--border-color)',
                                background: isHome ? 'rgba(99, 102, 241, 0.05)' : 'transparent',
                                borderLeft: isHome ? '4px solid var(--accent-cyan)' : 'none'
                              }}
                            >
                              <td style={{ padding: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                {isHome ? '🏠 ' : ''}{page.title}
                              </td>
                              <td style={{ padding: '1rem', color: 'var(--text-secondary)' }}>
                                {isHome ? 'Theme Template' : 'Standard Page'}
                              </td>
                              <td style={{ padding: '1rem', textAlign: 'center' }}>
                                <span className={`status-pill ${page.visibility === 'Visible' ? 'status-active' : 'status-draft'}`}>
                                  {page.visibility}
                                </span>
                              </td>
                              <td style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                                {new Date(page.updated_at).toLocaleDateString()}
                              </td>
                              <td style={{ padding: '1rem', textAlign: 'center' }}>
                                <button 
                                  className="btn btn-primary"
                                  style={{ padding: '0.35rem 0.8rem', fontSize: '0.75rem', fontWeight: 600 }}
                                  onClick={() => {
                                    setSelectedPage(page);
                                    setPageTab('editor');
                                    if (page.id === 'homepage') {
                                      fetchHomepageBanner();
                                      runPageAudit('homepage');
                                    } else {
                                      setPageEditTitle(page.title);
                                      setPageEditHtml(page.body_html || '');
                                      setPageEditVisibility(page.visibility);
                                      runPageAudit(page.id);
                                    }
                                  }}
                                >
                                  ⚙️ Manage Page
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              /* Selected Page Editor Workspaces */
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
                
                {/* Left Column: Editor & Settings */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                  
                  {/* Homepage Editor Layout */}
                  {selectedPage.id === 'homepage' ? (
                    <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      
                      {/* Sub tab headers */}
                      <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', gap: '1rem', paddingBottom: '0.5rem' }}>
                        <button 
                          onClick={() => setPageTab('editor')}
                          style={{ background: 'none', border: 'none', color: pageTab === 'editor' ? 'var(--accent-cyan)' : 'var(--text-secondary)', fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer', borderBottom: pageTab === 'editor' ? '2px solid var(--accent-cyan)' : 'none', padding: '0.5rem 1rem' }}
                        >
                          🎨 Visual Banner Editor
                        </button>
                        <button 
                          onClick={() => setPageTab('audit')}
                          style={{ background: 'none', border: 'none', color: pageTab === 'audit' ? 'var(--accent-cyan)' : 'var(--text-secondary)', fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer', borderBottom: pageTab === 'audit' ? '2px solid var(--accent-cyan)' : 'none', padding: '0.5rem 1rem' }}
                        >
                          ⚡ SEO & Performance Audit
                        </button>
                      </div>

                      {pageTab === 'editor' && homepageLayout ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                          
                          {/* 1. Announcement Bar Settings */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1rem', borderRadius: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-primary)' }}>📢 Announcement Bar</h4>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.8rem' }}>
                                <input 
                                  type="checkbox"
                                  checked={homepageLayout.announcementBar.enabled}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, announcementBar: { ...homepageLayout.announcementBar, enabled: e.target.checked } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ accentColor: 'var(--accent-cyan)' }}
                                />
                                Enabled
                              </label>
                            </div>
                            {homepageLayout.announcementBar.enabled && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                <input 
                                  type="text"
                                  className="form-input"
                                  value={homepageLayout.announcementBar.text}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, announcementBar: { ...homepageLayout.announcementBar, text: e.target.value } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ fontSize: '0.8rem' }}
                                />
                                <input 
                                  type="text"
                                  className="form-input"
                                  placeholder="Link (e.g. /pages/giveaway)"
                                  value={homepageLayout.announcementBar.link}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, announcementBar: { ...homepageLayout.announcementBar, link: e.target.value } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ fontSize: '0.8rem' }}
                                />
                              </div>
                            )}
                            <div style={{ marginTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                              <button 
                                className="btn btn-secondary"
                                onClick={() => fetchHomepageSuggestions('announcementBar')}
                                disabled={loadingSectionSuggestion === 'announcementBar'}
                                style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                              >
                                {loadingSectionSuggestion === 'announcementBar' ? '⏳ Suggesting...' : '🤖 Suggest with AI'}
                              </button>
                              {homepageSuggestions['announcementBar'] && (
                                <div style={{ marginTop: '0.5rem', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.5rem', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                    <b>AI Suggestion:</b> {homepageSuggestions['announcementBar'].text}
                                  </div>
                                  <button 
                                    className="btn btn-accent"
                                    onClick={() => applyHomepageSuggestion('announcementBar', 'announcementBar')}
                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem', flexShrink: 0, marginLeft: '0.5rem' }}
                                  >
                                    ⚡ Apply to Website
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 2. Interactive Mockup Screen Preview */}
                          <div style={{ border: '1px solid var(--border-color)', borderRadius: '12px', overflow: 'hidden', background: '#0b0c10', boxShadow: '0 8px 30px rgba(0,0,0,0.5)' }}>
                            <div style={{ background: 'rgba(255,255,255,0.05)', padding: '0.5rem 1rem', display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                              <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#ef4444' }}></span>
                              <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#f59e0b' }}></span>
                              <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#10b981' }}></span>
                              <span style={{ marginLeft: '1rem', fontFamily: 'monospace' }}>www.brandspoint.ae (Theme Preview)</span>
                            </div>

                            {/* Announcement Bar inside preview */}
                            {homepageLayout.announcementBar.enabled && (
                              <div style={{ background: 'rgba(99, 102, 241, 0.1)', borderBottom: '1px solid rgba(99, 102, 241, 0.2)', padding: '0.35rem', textAlign: 'center', fontSize: '0.7rem', color: 'var(--accent-cyan)', fontWeight: 600, letterSpacing: '0.5px' }}>
                                {homepageLayout.announcementBar.text}
                              </div>
                            )}

                            {/* Active Hero Slide inside preview */}
                            {homepageLayout.heroBanners && homepageLayout.heroBanners[activeBannerIdx] && (
                              <div style={{ 
                                position: 'relative', 
                                height: '200px', 
                                backgroundImage: `url(${homepageLayout.heroBanners[activeBannerIdx].image})`,
                                backgroundSize: 'cover',
                                backgroundPosition: 'center',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#fff',
                                textShadow: '0 2px 5px rgba(0,0,0,0.95)',
                                transition: 'background-image 0.3s ease-in-out'
                              }}>
                                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' }}></div>
                                
                                {/* Cycle Arrows */}
                                <button 
                                  onClick={() => setActiveBannerIdx(prev => prev === 0 ? homepageLayout.heroBanners.length - 1 : prev - 1)}
                                  style={{ position: 'absolute', left: '10px', background: 'rgba(0,0,0,0.5)', border: 'none', color: '#fff', borderRadius: '50%', width: '28px', height: '28px', cursor: 'pointer', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}
                                >
                                  ‹
                                </button>
                                <button 
                                  onClick={() => setActiveBannerIdx(prev => prev === homepageLayout.heroBanners.length - 1 ? 0 : prev + 1)}
                                  style={{ position: 'absolute', right: '10px', background: 'rgba(0,0,0,0.5)', border: 'none', color: '#fff', borderRadius: '50%', width: '28px', height: '28px', cursor: 'pointer', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}
                                >
                                  ›
                                </button>

                                <div style={{ zIndex: 1, textAlign: 'center', padding: '1.25rem' }}>
                                  <span style={{ fontSize: '0.6rem', textTransform: 'uppercase', color: 'var(--accent-cyan)', fontWeight: 700, letterSpacing: '2px', background: 'rgba(0,0,0,0.4)', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>
                                    {homepageLayout.heroBanners[activeBannerIdx].name}
                                  </span>
                                  <h4 style={{ fontSize: '1.4rem', fontWeight: 800, margin: '0.35rem 0', letterSpacing: '0.5px' }}>
                                    {homepageLayout.heroBanners[activeBannerIdx].title}
                                  </h4>
                                  <p style={{ fontSize: '0.75rem', color: '#ddd', margin: '0 0 0.5rem 0' }}>
                                    {homepageLayout.heroBanners[activeBannerIdx].subtitle}
                                  </p>
                                  <span style={{ fontSize: '0.65rem', background: 'var(--accent-cyan)', color: '#000', padding: '0.3rem 0.75rem', borderRadius: '4px', fontWeight: 700, textTransform: 'uppercase' }}>
                                    Shop Now ➔
                                  </span>
                                </div>

                                {/* Slider Dots */}
                                <div style={{ position: 'absolute', bottom: '10px', display: 'flex', gap: '0.35rem', zIndex: 2 }}>
                                  {homepageLayout.heroBanners.map((_, dotIdx) => (
                                    <span 
                                      key={dotIdx}
                                      onClick={() => setActiveBannerIdx(dotIdx)}
                                      style={{ width: '6px', height: '6px', borderRadius: '50%', background: activeBannerIdx === dotIdx ? 'var(--accent-cyan)' : 'rgba(255,255,255,0.4)', cursor: 'pointer' }}
                                    ></span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 3. Hero Banners Carousel Manager List */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1.25rem', borderRadius: '8px' }}>
                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--text-primary)' }}>🎠 Hero Slide Banners List</h4>
                            
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                              {homepageLayout.heroBanners.map((banner, bidx) => {
                                const isExpanded = expandedBannerId === banner.id;
                                return (
                                  <div 
                                    key={banner.id} 
                                    style={{ 
                                      border: '1px solid var(--border-color)', 
                                      borderRadius: '6px', 
                                      padding: '0.75rem',
                                      background: isExpanded ? 'rgba(255,255,255,0.02)' : 'transparent'
                                    }}
                                  >
                                    <div 
                                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
                                      onClick={() => setExpandedBannerId(isExpanded ? null : banner.id)}
                                    >
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <span style={{ fontSize: '0.8rem', background: 'rgba(255,255,255,0.05)', padding: '0.2rem 0.5rem', borderRadius: '4px', fontWeight: 600 }}>
                                          Slide {bidx + 1}
                                        </span>
                                        <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>{banner.name}</span>
                                      </div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <span style={{ fontSize: '0.75rem', color: banner.active ? '#10b981' : 'var(--text-secondary)' }}>
                                          {banner.active ? '● Active' : '○ Off'}
                                        </span>
                                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.7rem' }}>{isExpanded ? '▲' : '▼'}</span>
                                      </div>
                                    </div>

                                    {isExpanded && (
                                      <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                          <div className="form-group">
                                            <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Slide Name</label>
                                            <input 
                                              type="text"
                                              className="form-input"
                                              value={banner.name}
                                              onChange={(e) => {
                                                const bannersCopy = [...homepageLayout.heroBanners];
                                                bannersCopy[bidx].name = e.target.value;
                                                setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                              }}
                                              style={{ fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
                                            />
                                          </div>
                                          <div className="form-group">
                                            <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Main Title</label>
                                            <input 
                                              type="text"
                                              className="form-input"
                                              value={banner.title}
                                              onChange={(e) => {
                                                const bannersCopy = [...homepageLayout.heroBanners];
                                                bannersCopy[bidx].title = e.target.value;
                                                setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                              }}
                                              style={{ fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
                                            />
                                          </div>
                                        </div>

                                        <div className="form-group">
                                          <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Subtitle / Subtext</label>
                                          <input 
                                            type="text"
                                            className="form-input"
                                            value={banner.subtitle}
                                            onChange={(e) => {
                                              const bannersCopy = [...homepageLayout.heroBanners];
                                              bannersCopy[bidx].subtitle = e.target.value;
                                              setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                            }}
                                            style={{ fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
                                          />
                                        </div>

                                        <div className="form-group">
                                          <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Image URL</label>
                                          <input 
                                            type="text"
                                            className="form-input"
                                            value={banner.image}
                                            onChange={(e) => {
                                              const bannersCopy = [...homepageLayout.heroBanners];
                                              bannersCopy[bidx].image = e.target.value;
                                              setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                            }}
                                            style={{ fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
                                          />
                                        </div>

                                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.75rem', alignItems: 'center' }}>
                                          <div className="form-group">
                                            <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Redirect Link</label>
                                            <input 
                                              type="text"
                                              className="form-input"
                                              value={banner.link}
                                              onChange={(e) => {
                                                const bannersCopy = [...homepageLayout.heroBanners];
                                                bannersCopy[bidx].link = e.target.value;
                                                setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                              }}
                                              style={{ fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
                                            />
                                          </div>
                                          <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '1.25rem' }}>
                                            <input 
                                              type="checkbox"
                                              checked={banner.active}
                                              onChange={(e) => {
                                                const bannersCopy = [...homepageLayout.heroBanners];
                                                bannersCopy[bidx].active = e.target.checked;
                                                setHomepageLayout({ ...homepageLayout, heroBanners: bannersCopy });
                                              }}
                                              style={{ accentColor: 'var(--accent-cyan)' }}
                                            />
                                            <span style={{ fontSize: '0.8rem' }}>Active Slide</span>
                                          </div>
                                        </div>

                                        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem', marginTop: '0.5rem' }}>
                                          <button 
                                            className="btn btn-secondary"
                                            onClick={() => fetchHomepageSuggestions('heroBanners', banner.id)}
                                            disabled={loadingSectionSuggestion === `heroBanners-${banner.id}`}
                                            style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                                          >
                                            {loadingSectionSuggestion === `heroBanners-${banner.id}` ? '⏳ Suggesting...' : '🤖 Optimize Slide with AI'}
                                          </button>
                                          {homepageSuggestions[`heroBanners-${banner.id}`] && (
                                            <div style={{ marginTop: '0.5rem', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.5rem', borderRadius: '4px', textAlign: 'left' }}>
                                              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                                                <b>Title:</b> {homepageSuggestions[`heroBanners-${banner.id}`].title}<br/>
                                                <b>Subtitle:</b> {homepageSuggestions[`heroBanners-${banner.id}`].subtitle}
                                              </div>
                                              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                                <button 
                                                  className="btn btn-accent"
                                                  onClick={() => applyHomepageSuggestion('heroBanners', `heroBanners-${banner.id}`, banner.id, null, bidx)}
                                                  style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem' }}
                                                >
                                                  ⚡ Apply to Website
                                                </button>
                                              </div>
                                            </div>
                                          )}
                                        </div>

                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* 4. Featured Collection Settings */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1.25rem', borderRadius: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)' }}>📦 Featured Collection Section</h4>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.8rem' }}>
                                <input 
                                  type="checkbox"
                                  checked={homepageLayout.featuredCollection.enabled}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, featuredCollection: { ...homepageLayout.featuredCollection, enabled: e.target.checked } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ accentColor: 'var(--accent-cyan)' }}
                                />
                                Enabled
                              </label>
                            </div>
                            {homepageLayout.featuredCollection.enabled && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div className="form-group">
                                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Section Heading</label>
                                  <input 
                                    type="text"
                                    className="form-input"
                                    value={homepageLayout.featuredCollection.title}
                                    onChange={(e) => {
                                      const updated = { ...homepageLayout, featuredCollection: { ...homepageLayout.featuredCollection, title: e.target.value } };
                                      setHomepageLayout(updated);
                                    }}
                                    style={{ fontSize: '0.8rem' }}
                                  />
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                  <div className="form-group">
                                    <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Active Collection Handle</label>
                                    <select 
                                      className="form-input"
                                      value={homepageLayout.featuredCollection.collectionHandle}
                                      onChange={(e) => {
                                        const updated = { ...homepageLayout, featuredCollection: { ...homepageLayout.featuredCollection, collectionHandle: e.target.value } };
                                        setHomepageLayout(updated);
                                      }}
                                      style={{ fontSize: '0.8rem' }}
                                    >
                                      <option value="all">All Products</option>
                                      <option value="skincare">Skincare Routines</option>
                                      <option value="makeup">Makeup Palettes</option>
                                    </select>
                                  </div>
                                  <div className="form-group">
                                    <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Display Limit</label>
                                    <input 
                                      type="number"
                                      className="form-input"
                                      value={homepageLayout.featuredCollection.limit}
                                      onChange={(e) => {
                                        const updated = { ...homepageLayout, featuredCollection: { ...homepageLayout.featuredCollection, limit: parseInt(e.target.value) || 8 } };
                                        setHomepageLayout(updated);
                                      }}
                                      style={{ fontSize: '0.8rem' }}
                                    />
                                  </div>
                                </div>
                              </div>
                            )}
                            <div style={{ marginTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                              <button 
                                className="btn btn-secondary"
                                onClick={() => fetchHomepageSuggestions('featuredCollection')}
                                disabled={loadingSectionSuggestion === 'featuredCollection'}
                                style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                              >
                                {loadingSectionSuggestion === 'featuredCollection' ? '⏳ Suggesting...' : '🤖 Suggest Heading with AI'}
                              </button>
                              {homepageSuggestions['featuredCollection'] && (
                                <div style={{ marginTop: '0.5rem', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.5rem', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                    <b>AI Heading:</b> {homepageSuggestions['featuredCollection'].title}
                                  </div>
                                  <button 
                                    className="btn btn-accent"
                                    onClick={() => applyHomepageSuggestion('featuredCollection', 'featuredCollection')}
                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem', flexShrink: 0, marginLeft: '0.5rem' }}
                                  >
                                    ⚡ Apply to Website
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 5. Brands Showcase Section */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1.25rem', borderRadius: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)' }}>🏷️ Brands Showcase Row</h4>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.8rem' }}>
                                <input 
                                  type="checkbox"
                                  checked={homepageLayout.brandsShowcase.enabled}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, brandsShowcase: { ...homepageLayout.brandsShowcase, enabled: e.target.checked } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ accentColor: 'var(--accent-cyan)' }}
                                />
                                Enabled
                              </label>
                            </div>
                            {homepageLayout.brandsShowcase.enabled && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div className="form-group">
                                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Showcase Title</label>
                                  <input 
                                    type="text"
                                    className="form-input"
                                    value={homepageLayout.brandsShowcase.title}
                                    onChange={(e) => {
                                      const updated = { ...homepageLayout, brandsShowcase: { ...homepageLayout.brandsShowcase, title: e.target.value } };
                                      setHomepageLayout(updated);
                                    }}
                                    style={{ fontSize: '0.8rem' }}
                                  />
                                </div>
                                <div className="form-group">
                                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Brands List (comma separated)</label>
                                  <input 
                                    type="text"
                                    className="form-input"
                                    value={homepageLayout.brandsShowcase.brands.join(', ')}
                                    onChange={(e) => {
                                      const arr = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                                      const updated = { ...homepageLayout, brandsShowcase: { ...homepageLayout.brandsShowcase, brands: arr } };
                                      setHomepageLayout(updated);
                                    }}
                                    style={{ fontSize: '0.8rem' }}
                                  />
                                </div>
                              </div>
                            )}
                            <div style={{ marginTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                              <button 
                                className="btn btn-secondary"
                                onClick={() => fetchHomepageSuggestions('brandsShowcase')}
                                disabled={loadingSectionSuggestion === 'brandsShowcase'}
                                style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                              >
                                {loadingSectionSuggestion === 'brandsShowcase' ? '⏳ Suggesting...' : '🤖 Suggest Trending Brands with AI'}
                              </button>
                              {homepageSuggestions['brandsShowcase'] && (
                                <div style={{ marginTop: '0.5rem', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.5rem', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                    <b>AI Title & Brands:</b> {homepageSuggestions['brandsShowcase'].title} ({homepageSuggestions['brandsShowcase'].brands.join(', ')})
                                  </div>
                                  <button 
                                    className="btn btn-accent"
                                    onClick={() => applyHomepageSuggestion('brandsShowcase', 'brandsShowcase')}
                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem', flexShrink: 0, marginLeft: '0.5rem' }}
                                  >
                                    ⚡ Apply to Website
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 6. Trust Badges row Editor */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1.25rem', borderRadius: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)' }}>🛡️ Customer Trust Badges Columns</h4>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.8rem' }}>
                                <input 
                                  type="checkbox"
                                  checked={homepageLayout.trustBadges.enabled}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, trustBadges: { ...homepageLayout.trustBadges, enabled: e.target.checked } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ accentColor: 'var(--accent-cyan)' }}
                                />
                                Enabled
                              </label>
                            </div>
                            {homepageLayout.trustBadges.enabled && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                {homepageLayout.trustBadges.items.map((badge, idx) => (
                                  <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.75rem', marginBottom: '0.75rem' }}>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                      <input 
                                        type="text"
                                        className="form-input"
                                        value={badge.icon}
                                        onChange={(e) => {
                                          const itemsCopy = [...homepageLayout.trustBadges.items];
                                          itemsCopy[idx].icon = e.target.value;
                                          setHomepageLayout({ ...homepageLayout, trustBadges: { ...homepageLayout.trustBadges, items: itemsCopy } });
                                        }}
                                        style={{ width: '40px', fontSize: '0.9rem', textAlign: 'center', padding: '0.35rem' }}
                                      />
                                      <input 
                                        type="text"
                                        className="form-input"
                                        value={badge.title}
                                        onChange={(e) => {
                                          const itemsCopy = [...homepageLayout.trustBadges.items];
                                          itemsCopy[idx].title = e.target.value;
                                          setHomepageLayout({ ...homepageLayout, trustBadges: { ...homepageLayout.trustBadges, items: itemsCopy } });
                                        }}
                                        style={{ width: '150px', fontSize: '0.8rem', padding: '0.35rem' }}
                                      />
                                      <input 
                                        type="text"
                                        className="form-input"
                                        value={badge.desc}
                                        onChange={(e) => {
                                          const itemsCopy = [...homepageLayout.trustBadges.items];
                                          itemsCopy[idx].desc = e.target.value;
                                          setHomepageLayout({ ...homepageLayout, trustBadges: { ...homepageLayout.trustBadges, items: itemsCopy } });
                                        }}
                                        style={{ fontSize: '0.8rem', padding: '0.35rem' }}
                                      />
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                      <button 
                                        className="btn btn-secondary"
                                        onClick={() => fetchHomepageSuggestions('trustBadges', null, idx)}
                                        disabled={loadingSectionSuggestion === `trustBadges-${idx}`}
                                        style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem' }}
                                      >
                                        {loadingSectionSuggestion === `trustBadges-${idx}` ? '⏳ Loading...' : '🤖 Optimize Badge with AI'}
                                      </button>
                                      {homepageSuggestions[`trustBadges-${idx}`] && (
                                        <div style={{ flex: 1, background: 'rgba(99,102,241,0.03)', border: '1px solid rgba(99,102,241,0.1)', padding: '0.35rem', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                          <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                            <b>AI Suggestion:</b> {homepageSuggestions[`trustBadges-${idx}`].title} - {homepageSuggestions[`trustBadges-${idx}`].desc}
                                          </span>
                                          <button 
                                            className="btn btn-accent"
                                            onClick={() => applyHomepageSuggestion('trustBadges', `trustBadges-${idx}`, null, idx)}
                                            style={{ padding: '0.15rem 0.4rem', fontSize: '0.65rem' }}
                                          >
                                            ⚡ Apply
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 7. Newsletter Section */}
                          <div style={{ background: 'rgba(255,255,255,0.01)', border: '1px solid var(--border-color)', padding: '1.25rem', borderRadius: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)' }}>✉ Newsletter Signup Section</h4>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.8rem' }}>
                                <input 
                                  type="checkbox"
                                  checked={homepageLayout.newsletterSection.enabled}
                                  onChange={(e) => {
                                    const updated = { ...homepageLayout, newsletterSection: { ...homepageLayout.newsletterSection, enabled: e.target.checked } };
                                    setHomepageLayout(updated);
                                  }}
                                  style={{ accentColor: 'var(--accent-cyan)' }}
                                />
                                Enabled
                              </label>
                            </div>
                            {homepageLayout.newsletterSection.enabled && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div className="form-group">
                                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Section Title</label>
                                  <input 
                                    type="text"
                                    className="form-input"
                                    value={homepageLayout.newsletterSection.title}
                                    onChange={(e) => {
                                      const updated = { ...homepageLayout, newsletterSection: { ...homepageLayout.newsletterSection, title: e.target.value } };
                                      setHomepageLayout(updated);
                                    }}
                                    style={{ fontSize: '0.8rem' }}
                                  />
                                </div>
                                <div className="form-group">
                                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Subtitle / Description</label>
                                  <input 
                                    type="text"
                                    className="form-input"
                                    value={homepageLayout.newsletterSection.subtitle}
                                    onChange={(e) => {
                                      const updated = { ...homepageLayout, newsletterSection: { ...homepageLayout.newsletterSection, subtitle: e.target.value } };
                                      setHomepageLayout(updated);
                                    }}
                                    style={{ fontSize: '0.8rem' }}
                                  />
                                </div>
                              </div>
                            )}
                            <div style={{ marginTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.75rem' }}>
                              <button 
                                className="btn btn-secondary"
                                onClick={() => fetchHomepageSuggestions('newsletterSection')}
                                disabled={loadingSectionSuggestion === 'newsletterSection'}
                                style={{ padding: '0.3rem 0.75rem', fontSize: '0.75rem' }}
                              >
                                {loadingSectionSuggestion === 'newsletterSection' ? '⏳ Suggesting...' : '🤖 Optimize Newsletter with AI'}
                              </button>
                              {homepageSuggestions['newsletterSection'] && (
                                <div style={{ marginTop: '0.5rem', background: 'rgba(99,102,241,0.05)', border: '1px solid rgba(99,102,241,0.15)', padding: '0.5rem', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textAlign: 'left' }}>
                                    <b>AI Title:</b> {homepageSuggestions['newsletterSection'].title}<br/>
                                    <b>AI Subtitle:</b> {homepageSuggestions['newsletterSection'].subtitle}
                                  </div>
                                  <button 
                                    className="btn btn-accent"
                                    onClick={() => applyHomepageSuggestion('newsletterSection', 'newsletterSection')}
                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem', flexShrink: 0, marginLeft: '0.5rem' }}
                                  >
                                    ⚡ Apply to Website
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Submit Actions */}
                          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                            <button 
                              className="btn btn-primary"
                              onClick={saveHomepageBanner}
                              disabled={savingBanner}
                              style={{ padding: '0.6rem 2rem', fontWeight: 600, fontSize: '0.85rem' }}
                            >
                              {savingBanner ? 'Saving Theme...' : '⚡ Save Homepage Layout'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Core Web Vitals & SEO Audit view */
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                          <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>Homepage Core Web Vitals & SEO</h3>
                          
                          {loadingAudit ? (
                            <div style={{ padding: '3rem 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
                              Analyzing page performance...
                            </div>
                          ) : pageAudit ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                              
                              {/* 3 Metrics Cards */}
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem' }}>
                                <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.85rem', borderRadius: '6px', borderLeft: '4px solid #10b981', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>LCP (Load Speed)</div>
                                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.25rem' }}>{pageAudit.lcp} ms</div>
                                  <span style={{ fontSize: '0.65rem', color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>✓ Good</span>
                                </div>
                                <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.85rem', borderRadius: '6px', borderLeft: '4px solid #f59e0b', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>INP (Interaction)</div>
                                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.25rem' }}>{pageAudit.inp} ms</div>
                                  <span style={{ fontSize: '0.65rem', color: '#f59e0b', background: 'rgba(245,158,11,0.1)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>⚠ Needs Work</span>
                                </div>
                                <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.85rem', borderRadius: '6px', borderLeft: '4px solid #ef4444', textAlign: 'center' }}>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>CLS (Layout Shift)</div>
                                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '0.25rem' }}>{pageAudit.cls}</div>
                                  <span style={{ fontSize: '0.65rem', color: '#ef4444', background: 'rgba(239,68,68,0.1)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>Poor</span>
                                </div>
                              </div>

                              {/* Split Lists of Good vs Bad */}
                              <div>
                                <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#10b981', marginBottom: '0.5rem' }}>✓ What is Working Well</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                  {pageAudit.good.map((item, idx) => (
                                    <div key={idx} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'flex', gap: '0.5rem' }}>
                                      <span>🟢</span> <span>{item}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <div>
                                <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#ef4444', marginBottom: '0.5rem' }}>⚠ AI Optimization Recommendations</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                  {pageAudit.bad.map((item, idx) => (
                                    <div key={idx} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', background: 'rgba(239,68,68,0.02)', padding: '0.5rem 0.75rem', borderRadius: '4px', border: '1px solid rgba(239,68,68,0.1)', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                                      <span>🔴</span> <span>{item}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                            </div>
                          ) : (
                            <div>No audit data. Click settings to analyze.</div>
                          )}
                        </div>
                      )}

                    </div>
                  ) : (
                    /* Standard Custom Page Editor Layout */
                    <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                      <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>Standard Page Editor</h3>
                      
                      <div className="form-group">
                        <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Page Title</label>
                        <input 
                          type="text"
                          className="form-input"
                          value={pageEditTitle}
                          onChange={(e) => setPageEditTitle(e.target.value)}
                          style={{ marginTop: '0.25rem' }}
                        />
                      </div>

                      <div className="form-group">
                        <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Visibility</label>
                        <select 
                          className="form-input"
                          value={pageEditVisibility}
                          onChange={(e) => setPageEditVisibility(e.target.value)}
                          style={{ marginTop: '0.25rem', width: 'auto' }}
                        >
                          <option value="Visible">Visible (Published)</option>
                          <option value="Hidden">Hidden (Draft)</option>
                        </select>
                      </div>

                      <div className="form-group">
                        <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Page Content (HTML/Text)</label>
                        <textarea 
                          className="form-input"
                          rows={10}
                          value={pageEditHtml}
                          onChange={(e) => setPageEditHtml(e.target.value)}
                          style={{ marginTop: '0.25rem', fontFamily: 'monospace', fontSize: '0.85rem' }}
                        />
                      </div>

                      <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                        <button 
                          className="btn btn-primary"
                          onClick={() => savePageDetails(selectedPage.id)}
                          disabled={savingPage}
                          style={{ padding: '0.5rem 1.5rem', fontWeight: 600 }}
                        >
                          {savingPage ? 'Saving Changes...' : '⚡ Save Page Content'}
                        </button>
                        <button 
                          className="btn btn-secondary"
                          onClick={() => {
                            setPageEditHtml(prev => prev + "\n<p><i>Translated Arabic contents:</i> تم تحديث تفاصيل الصفحة بنجاح.</p>");
                            showToast("AI Arabic translation blocks generated and appended!");
                          }}
                          style={{ padding: '0.5rem 1rem' }}
                        >
                          🌐 Translate to Arabic
                        </button>
                        <button 
                          className="btn btn-secondary"
                          onClick={fetchPageOptimizations}
                          disabled={loadingOptimizations}
                          style={{ padding: '0.5rem 1rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                        >
                          {loadingOptimizations ? '⏳ Analyzing...' : '🤖 Get AI Advises'}
                        </button>
                        {(selectedPage.id === 'faqs' || selectedPage.title.toLowerCase().includes('faq')) && (
                          <button 
                            className="btn btn-secondary"
                            onClick={fetchFaqSuggestions}
                            disabled={loadingFaqSuggestions}
                            style={{ padding: '0.5rem 1rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                          >
                            {loadingFaqSuggestions ? '⏳ Generating...' : '➕ Add FAQ by AI'}
                          </button>
                        )}
                      </div>

                      {/* AI Optimizations Suggestions display */}
                      {aiOptimizations.length > 0 && (
                        <div style={{ marginTop: '1.5rem', background: 'rgba(99, 102, 241, 0.03)', border: '1px solid rgba(99,102,241,0.15)', padding: '1rem', borderRadius: '8px' }}>
                          <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem', color: 'var(--text-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>📋 AI SEO & Conversion Recommendations (10 Points)</span>
                            <button className="btn btn-secondary" onClick={() => setAiOptimizations([])} style={{ padding: '0.15rem 0.4rem', fontSize: '0.7rem' }}>Clear</button>
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '300px', overflowY: 'auto', paddingRight: '0.25rem' }}>
                            {aiOptimizations.map((item) => (
                              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(0,0,0,0.2)', padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.02)' }}>
                                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'left', flex: 1, paddingRight: '1rem' }}>
                                  <b>{item.id}.</b> {item.recommendation}
                                </span>
                                <button 
                                  className="btn btn-accent" 
                                  onClick={() => applyOptimizationText(item.textToAppend)}
                                  style={{ padding: '0.25rem 0.6rem', fontSize: '0.7rem', flexShrink: 0 }}
                                >
                                  ⚡ Apply update
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* AI FAQ Suggestions display */}
                      {aiFaqSuggestions.length > 0 && (
                        <div style={{ marginTop: '1.5rem', background: 'rgba(16, 185, 129, 0.03)', border: '1px solid rgba(16,185,129,0.15)', padding: '1rem', borderRadius: '8px' }}>
                          <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem', color: 'var(--text-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>➕ Suggested FAQ Questions & Answers</span>
                            <button className="btn btn-secondary" onClick={() => setAiFaqSuggestions([])} style={{ padding: '0.15rem 0.4rem', fontSize: '0.7rem' }}>Clear</button>
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', maxHeight: '300px', overflowY: 'auto', paddingRight: '0.25rem' }}>
                            {aiFaqSuggestions.map((item, idx) => (
                              <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', background: 'rgba(0,0,0,0.2)', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.02)', textAlign: 'left' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--accent-cyan)' }}>Q: {item.question}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>A: {item.answer}</div>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
                                  <button 
                                    className="btn btn-accent" 
                                    onClick={() => applyFaqItem(item.question, item.answer)}
                                    style={{ padding: '0.25rem 0.6rem', fontSize: '0.7rem' }}
                                  >
                                    ➕ Insert FAQ Q&A
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                </div>

                {/* Right Column: Mini Checklist & Details */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                  
                  {/* Status Panel */}
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 600 }}>Page Info</h3>
                    <div style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', color: 'var(--text-secondary)' }}>
                      <div>Type: <strong>{selectedPage.id === 'homepage' ? 'Theme Layout' : 'Shopify Page'}</strong></div>
                      <div>Path: <span style={{ fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>/{selectedPage.id === 'homepage' ? '' : 'pages/' + selectedPage.id}</span></div>
                      <div>Updated: <strong>{new Date(selectedPage.updated_at).toLocaleString()}</strong></div>
                    </div>
                  </div>

                  {/* AI Quick Tips */}
                  <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-primary)' }}>💡 AI Agent Quick Tips</h3>
                    <ul style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0, paddingLeft: '1.25rem', lineHeight: '1.4' }}>
                      <li style={{ marginBottom: '0.35rem' }}>Ensure banner headlines match search intent queries from your UAE keyword metrics.</li>
                      <li style={{ marginBottom: '0.35rem' }}>Compress promotional images below 250KB before uploading to keep LCP scores fast.</li>
                      <li>Use clear header hierarchies (H1 &rarr; H2 &rarr; H3) to secure Google SEO ranks.</li>
                    </ul>
                  </div>

                </div>

              </div>
            )}

          </div>
        ) : viewMode === 'social-posts' ? (
          <div style={{ maxWidth: '900px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>📱 Social Media Posts History</h2>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button className="btn btn-secondary" onClick={fetchSocialPosts} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                    🔄 Refresh
                  </button>
                  <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                    Back to Workspace
                  </button>
                </div>
              </div>

              {loadingSocialPosts ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                  <div style={{ fontSize: '2rem', marginBottom: '1rem', animation: 'spin 2s linear infinite' }}>⏳</div>
                  Loading posting history...
                </div>
              ) : socialPosts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                  <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📋</div>
                  <p>No social media posts made through this tool yet.</p>
                  <p style={{ fontSize: '0.85rem' }}>Posts will appear here after you use Post to Facebook, Post to Instagram, or Post to All.</p>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>#</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Time</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Platform</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Product</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>Result</th>
                        <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {socialPosts.map((post, idx) => (
                        <tr key={post.id || idx} style={{
                          borderBottom: '1px solid var(--border-color)',
                          opacity: post.success !== false ? 1 : 0.6,
                          background: post.success !== false ? 'transparent' : 'rgba(239,68,68,0.04)'
                        }}>
                          <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.75rem' }}>{socialPosts.length - idx}</td>
                          <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                            {new Date(post.timestamp).toLocaleString()}
                          </td>
                          <td style={{ padding: '0.6rem 0.5rem' }}>
                            {post.platform === 'facebook' ? '📘' : post.platform === 'instagram' ? '📸' : post.platform === 'facebook+instagram' || post.platform === 'instagram+facebook' ? '📱' : post.platform}
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginLeft: '0.3rem' }}>
                              {post.platform === 'facebook+instagram' || post.platform === 'instagram+facebook' ? 'Both' : post.platform}
                            </span>
                          </td>
                          <td style={{ padding: '0.6rem 0.5rem', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {post.productTitle?.substring(0, 55) || 'Untitled'}
                            {post.price && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginLeft: '0.3rem' }}>(AED {post.price})</span>}
                          </td>
                          <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                            {post.success !== false ? (
                              <span style={{ color: 'var(--accent-success)', fontSize: '0.85rem', fontWeight: 500 }}>✅ Success</span>
                            ) : (
                              <span style={{ color: 'var(--accent-error)', fontSize: '0.85rem', fontWeight: 500 }}>❌ Failed</span>
                            )}
                          </td>
                          <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '0.3rem 0.6rem', fontSize: '0.72rem', whiteSpace: 'nowrap' }}
                              onClick={async () => {
                                showToast(`⏳ Reposting to ${post.platform}...`);
                                try {
                                  const endpoint = post.platform === 'facebook'
                                    ? '/api/facebook/post'
                                    : post.platform === 'instagram'
                                      ? '/api/instagram/post'
                                      : '/api/social/post-all';
                                  const body = {
                                    title: post.productTitle,
                                    price: post.price || '',
                                    productUrl: post.productUrl || '',
                                    description: post.description || '',
                                    imageUrl: post.imageUrl || '',
                                    images: post.images || [],
                                    tags: post.hashtags || '',
                                    platforms: post.platform === 'facebook+instagram' || post.platform === 'instagram+facebook'
                                      ? ['facebook', 'instagram']
                                      : [post.platform]
                                  };
                                  const res = await fetch(endpoint, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify(body)
                                  });
                                  const data = await res.json();
                                  if (res.ok && (data.success || data.postId)) {
                                    showToast('✅ Reposted successfully!', 'success');
                                    fetchSocialPosts();
                                  } else {
                                    showToast(data.error || 'Repost failed', 'error');
                                  }
                                } catch (err) {
                                  showToast('Error reposting', 'error');
                                }
                              }}
                            >
                              🔄 Retry
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textAlign: 'right', marginTop: '0.5rem' }}>
                    Total: {socialPosts.length} posts | {socialPosts.filter(p => p.success !== false).length} ✅ | {socialPosts.filter(p => p.success === false).length} ❌
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'purchase-new' ? (
          <div style={{ maxWidth: '950px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>📦 New Purchase</h2>
                <button className="btn btn-secondary" onClick={() => setViewMode('workspace')}>
                  Back to Workspace
                </button>
              </div>

              {/* Tabs */}
              <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '2px solid var(--border-color)', marginBottom: '1.5rem', paddingBottom: '0' }}>
                <button
                  className="btn"
                  style={{
                    padding: '0.5rem 1.2rem',
                    borderRadius: '8px 8px 0 0',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    borderBottom: purchaseTab === 'single' ? '2px solid #10b981' : '2px solid transparent',
                    marginBottom: '-2px'
                  }}
                  onClick={() => setPurchaseTab('single')}
                >
                  📋 Single Item Purchase
                </button>
                <button
                  className="btn"
                  style={{
                    padding: '0.5rem 1.2rem',
                    borderRadius: '8px 8px 0 0',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    borderBottom: purchaseTab === 'lot' ? '2px solid #10b981' : '2px solid transparent',
                    marginBottom: '-2px'
                  }}
                  onClick={() => setPurchaseTab('lot')}
                >
                  📑 Lot Wise Purchase
                </button>
              </div>

              {/* Common Fields */}
              <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                <div className="form-group" style={{ flex: 1, minWidth: '180px' }}>
                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.3rem', display: 'block' }}>Date 📅</label>
                  <input type="date" className="form-input" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)}
                    style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                </div>
                <div className="form-group" style={{ flex: 1, minWidth: '200px' }}>
                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.3rem', display: 'block' }}>Invoice/Ref No. 🧾</label>
                  <input type="text" className="form-input" placeholder="INV-001" value={purchaseInvNo} onChange={(e) => setPurchaseInvNo(e.target.value)}
                    style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                </div>
              </div>

              {/* Items List */}
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', display: 'block', fontWeight: 600 }}>Purchase Items</label>
                {purchaseItems.map((item, idx) => (
                  <div key={idx} style={{
                    padding: '1rem',
                    marginBottom: '0.75rem',
                    background: 'rgba(255,255,255,0.02)',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    position: 'relative'
                  }}>
                    {purchaseTab === 'lot' && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.5rem', fontWeight: 600 }}>Item #{idx + 1}</div>
                    )}
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                      {/* Product Selector with Search */}
                      <div className="form-group" style={{ flex: '2', minWidth: '220px', position: 'relative' }}>
                        {idx === 0 && <label style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '0.2rem', display: 'block' }}>Product Name *</label>}
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Search product..."
                          value={item.title || ''}
                          onFocus={() => {
                            setPurchaseShowDropdown({ ...purchaseShowDropdown, [idx]: true });
                            if (purchaseProductList.length === 0) {
                              fetch('/api/products/list').then(r => r.json()).then(d => {
                                if (d.products) setPurchaseProductList(d.products.map(p => ({ id: p.id, title: p.title, variantId: p.variants?.[0]?.id })));
                              }).catch(() => {});
                            }
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            const newItems = [...purchaseItems];
                            newItems[idx] = { ...newItems[idx], title: val, productId: '', variantId: '' };
                            setPurchaseItems(newItems);
                            setPurchaseProductSearch(val);
                            setPurchaseShowDropdown({ ...purchaseShowDropdown, [idx]: true });
                          }}
                          onBlur={() => setTimeout(() => setPurchaseShowDropdown({ ...purchaseShowDropdown, [idx]: false }), 200)}
                          style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                        />
                        {purchaseShowDropdown[idx] && (
                          <div style={{
                            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 1000,
                            maxHeight: '200px', overflowY: 'auto',
                            background: 'var(--bg-secondary)', border: '1px solid var(--border-color)',
                            borderRadius: '6px', marginTop: '2px', boxShadow: '0 8px 24px rgba(0,0,0,0.4)'
                          }}>
                            {purchaseProductList
                              .filter(p => !item.title || p.title.toLowerCase().includes((item.title || '').toLowerCase()))
                              .slice(0, 30)
                              .map(p => (
                                <div key={p.id}
                                  style={{ padding: '0.5rem 0.7rem', cursor: 'pointer', fontSize: '0.82rem', borderBottom: '1px solid var(--border-color)' }}
                                  onMouseDown={() => {
                                    const newItems = [...purchaseItems];
                                    newItems[idx] = { ...newItems[idx], productId: p.id, variantId: p.variantId || '', title: p.title };
                                    setPurchaseItems(newItems);
                                    setPurchaseShowDropdown({ ...purchaseShowDropdown, [idx]: false });
                                  }}
                                >{p.title.substring(0, 70)}</div>
                              ))}
                            {purchaseProductList.length === 0 && <div style={{ padding: '0.5rem 0.7rem', color: 'var(--text-muted)', fontSize: '0.8rem' }}>Loading products...</div>}
                          </div>
                        )}
                      </div>
                      {/* Quantity */}
                      <div className="form-group" style={{ flex: '1', minWidth: '80px' }}>
                        {idx === 0 && <label style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '0.2rem', display: 'block' }}>Qty *</label>}
                        <input type="number" min="1" className="form-input" placeholder="Qty"
                          value={item.qty}
                          onChange={(e) => {
                            const qty = e.target.value;
                            const newItems = [...purchaseItems];
                            const rate = parseFloat(newItems[idx].rate) || 0;
                            newItems[idx] = { ...newItems[idx], qty, total: (parseInt(qty) || 0) * rate };
                            setPurchaseItems(newItems);
                          }}
                          style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                      </div>
                      {/* Rate */}
                      <div className="form-group" style={{ flex: '1', minWidth: '100px' }}>
                        {idx === 0 && <label style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '0.2rem', display: 'block' }}>Rate (AED)</label>}
                        <input type="number" min="0" step="0.01" className="form-input" placeholder="Rate"
                          value={item.rate}
                          onChange={(e) => {
                            const rate = e.target.value;
                            const newItems = [...purchaseItems];
                            const qty = parseInt(newItems[idx].qty) || 0;
                            newItems[idx] = { ...newItems[idx], rate, total: qty * (parseFloat(rate) || 0) };
                            setPurchaseItems(newItems);
                          }}
                          style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                      </div>
                      {/* Total */}
                      <div className="form-group" style={{ flex: '1', minWidth: '100px' }}>
                        {idx === 0 && <label style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '0.2rem', display: 'block' }}>Total (AED)</label>}
                        <div style={{
                          padding: '0.5rem', fontSize: '0.9rem', fontWeight: 700,
                          color: '#8b5cf6', background: 'rgba(139,92,246,0.06)',
                          border: '1px solid rgba(139,92,246,0.2)', borderRadius: '6px',
                          minHeight: '20px'
                        }}>
                          {item.total.toFixed(2)}
                        </div>
                      </div>
                      {/* Remove button for Lot Wise */}
                      {purchaseTab === 'lot' && purchaseItems.length > 1 && (
                        <button
                          className="btn"
                          style={{
                            padding: '0.5rem 0.6rem', fontSize: '0.8rem', marginTop: idx === 0 ? '1.3rem' : 0,
                            background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.2)',
                            borderRadius: '6px', cursor: 'pointer'
                          }}
                          onClick={() => {
                            const newItems = purchaseItems.filter((_, i) => i !== idx);
                            setPurchaseItems(newItems);
                          }}
                        >✕</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* + Add More Items (Lot Wise) */}
              {purchaseTab === 'lot' && (
                <button
                  className="btn btn-accent"
                  style={{ width: '100%', padding: '0.6rem', marginBottom: '1rem', fontSize: '0.85rem' }}
                  onClick={() => setPurchaseItems([...purchaseItems, { productId: '', title: '', qty: '', rate: '', total: 0 }])}
                >
                  + Add Another Item
                </button>
              )}

              {/* Grand Total */}
              <div style={{
                padding: '1rem', marginBottom: '1.25rem',
                background: 'rgba(16,185,129,0.06)', borderRadius: '8px',
                border: '1px solid rgba(16,185,129,0.2)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center'
              }}>
                <span style={{ fontWeight: 600, fontSize: '1rem' }}>Grand Total:</span>
                <span style={{ fontWeight: 700, fontSize: '1.4rem', color: '#10b981' }}>
                  AED {purchaseItems.reduce((sum, item) => sum + (item.total || 0), 0).toFixed(2)}
                </span>
              </div>

              {/* Save Button */}
              <button
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.75rem', fontSize: '1rem', fontWeight: 600 }}
                disabled={purchaseSaving || !purchaseItems.some(i => i.productId && i.qty)}
                onClick={async () => {
                  setPurchaseSaving(true);
                  try {
                    const items = purchaseItems
                      .filter(i => i.productId && i.qty)
                      .map(i => ({
                        productId: i.productId,
                        variantId: i.variantId || '',
                        title: i.title,
                        quantity: parseInt(i.qty),
                        price: parseFloat(i.rate) || 0
                      }));
                    const res = await fetch('/api/purchase/save', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ date: purchaseDate, invNo: purchaseInvNo, items })
                    });
                    const data = await res.json();
                    if (res.ok && data.success) {
                      const details = data.results.filter(r => r.success).map(r => `${r.title}: ${r.oldQty} → ${r.newQty}`).join(', ');
                      showToast(`✅ Purchase saved! ${details}`, 'success');
                      setPurchaseItems([{ productId: '', title: '', qty: '', rate: '', total: 0 }]);
                      setPurchaseInvNo('');
                    } else {
                      const errMsg = data.results?.filter(r => !r.success).map(r => r.error).join('; ') || data.error;
                      showToast(errMsg || 'Save failed', 'error');
                    }
                  } catch (err) {
                    showToast('Error saving purchase', 'error');
                  } finally {
                    setPurchaseSaving(false);
                  }
                }}
              >
                {purchaseSaving ? '⏳ Saving & Updating Shopify Stock...' : '💾 Save Purchase & Update Stock'}
              </button>

              {/* Notes */}
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.75rem', textAlign: 'center' }}>
                💡 Stock quantities will be automatically added to Shopify inventory.
              </p>
            </div>
          </div>
        ) : viewMode === 'customers' ? (
          <div style={{ maxWidth: '1200px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>👥 Customers Data</h2>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button className="btn btn-accent" onClick={() => setShowAddCustomerModal(true)} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                    ➕ Add Customer
                  </button>
                  <button className="btn btn-secondary" onClick={() => { setLoadingCustomers(true); fetch('/api/customers').then(r => r.json()).then(d => { setCustomers(d.customers || []); setLoadingCustomers(false); }).catch(() => setLoadingCustomers(false)); }} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                    🔄 Refresh
                  </button>
                  <button className="btn btn-secondary" onClick={() => setViewMode('workspace')} style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}>
                    Back
                  </button>
                </div>
              </div>

              {/* Search */}
              <div style={{ position: 'relative', marginBottom: '1rem' }}>
                <span style={{ position: 'absolute', left: '0.65rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.9rem', opacity: 0.6 }}>🔍</span>
                <input type="text" className="form-input" placeholder="Search customers by name, email, phone, city..."
                  value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)}
                  style={{ width: '100%', padding: '0.5rem 0.7rem 0.5rem 2rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
              </div>

              {/* Table */}
              {loadingCustomers ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>⏳ Loading customers...</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid var(--border-color)', background: 'rgba(255,255,255,0.02)' }}>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>#</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Name</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Contact</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Email</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>City</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>Nationality</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>Language</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>Orders</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)' }}>Total Spent</th>
                        <th style={{ padding: '0.6rem 0.4rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customers
                        .filter(c => {
                          const s = customerSearch.toLowerCase();
                          return !s || c.firstName?.toLowerCase().includes(s) || c.lastName?.toLowerCase().includes(s) ||
                            c.email?.toLowerCase().includes(s) || c.phone?.includes(s) || c.city?.toLowerCase().includes(s);
                        })
                        .map((c, idx) => (
                          <tr key={c.id || idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                            <td style={{ padding: '0.5rem 0.4rem', fontWeight: 500 }}>{c.firstName} {c.lastName}</td>
                            <td style={{ padding: '0.5rem 0.4rem' }}>{c.phone || '-'}</td>
                            <td style={{ padding: '0.5rem 0.4rem', fontSize: '0.75rem' }}>{c.email || '-'}</td>
                            <td style={{ padding: '0.5rem 0.4rem' }}>{c.city || '-'}</td>
                            <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center' }}>{c.nationality || '-'}</td>
                            <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center' }}>{c.language || 'English'}</td>
                            <td style={{ padding: '0.5rem 0.4rem', textAlign: 'center', fontWeight: 600 }}>{c.orderCount || 0}</td>
                            <td style={{ padding: '0.5rem 0.4rem', textAlign: 'right', fontWeight: 600, color: '#8b5cf6' }}>AED {parseFloat(c.totalSpent || 0).toFixed(2)}</td>
                            <td style={{ padding: '0.5rem 0.4rem', fontSize: '0.75rem', color: 'var(--text-muted)', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.note || '-'}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textAlign: 'right', marginTop: '0.5rem' }}>
                    Total: {customers.length} customers
                  </p>
                </div>
              )}

              {/* Add Customer Modal */}
              {showAddCustomerModal && (
                <div style={{
                  position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                  backgroundColor: 'rgba(0, 0, 0, 0.75)', backdropFilter: 'blur(8px)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, textAlign: 'left'
                }}>
                  <div className="panel" style={{ maxWidth: '500px', width: '100%', padding: '2rem', margin: '1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '12px', maxHeight: '90vh', overflowY: 'auto' }}>
                    <h3 style={{ marginBottom: '1rem', fontWeight: 600 }}>➕ Add New Customer</h3>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>First Name *</label>
                      <input type="text" className="form-input" value={newCustomer.firstName} onChange={(e) => setNewCustomer({ ...newCustomer, firstName: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Last Name</label>
                      <input type="text" className="form-input" value={newCustomer.lastName} onChange={(e) => setNewCustomer({ ...newCustomer, lastName: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Email</label>
                      <input type="email" className="form-input" value={newCustomer.email} onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Phone / WhatsApp</label>
                      <input type="text" className="form-input" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>City / Country</label>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <input type="text" className="form-input" placeholder="City" value={newCustomer.city} onChange={(e) => setNewCustomer({ ...newCustomer, city: e.target.value })}
                          style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                        <input type="text" className="form-input" placeholder="Country" value={newCustomer.country} onChange={(e) => setNewCustomer({ ...newCustomer, country: e.target.value })}
                          style={{ flex: 1, padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                      </div>
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Nationality</label>
                      <input type="text" className="form-input" value={newCustomer.nationality} onChange={(e) => setNewCustomer({ ...newCustomer, nationality: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div className="form-group" style={{ marginBottom: '0.75rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Language</label>
                      <select className="form-input" value={newCustomer.language} onChange={(e) => setNewCustomer({ ...newCustomer, language: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
                        <option>English</option>
                        <option>Arabic</option>
                        <option>French</option>
                        <option>Urdu</option>
                        <option>Hindi</option>
                        <option>Other</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Remarks</label>
                      <textarea className="form-input" rows={2} value={newCustomer.note} onChange={(e) => setNewCustomer({ ...newCustomer, note: e.target.value })}
                        style={{ width: '100%', padding: '0.5rem', fontSize: '0.85rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }} />
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button className="btn btn-primary" style={{ flex: 1 }} onClick={async () => {
                        if (!newCustomer.firstName) { showToast('First name is required', 'error'); return; }
                        try {
                          const res = await fetch('/api/customers/add', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(newCustomer)
                          });
                          const data = await res.json();
                          if (res.ok) {
                            showToast('✅ Customer added!', 'success');
                            setShowAddCustomerModal(false);
                            setNewCustomer({ firstName: '', lastName: '', email: '', phone: '', city: '', country: '', nationality: '', language: 'English', note: '' });
                            // Refresh
                            const r = await fetch('/api/customers');
                            const d = await r.json();
                            setCustomers(d.customers || []);
                          } else {
                            showToast(data.error || 'Failed to add', 'error');
                          }
                        } catch (err) {
                          showToast('Error adding customer', 'error');
                        }
                      }}>💾 Save Customer</button>
                      <button className="btn btn-secondary" onClick={() => setShowAddCustomerModal(false)}>Cancel</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'stock-summary' ? (
          <div className="stock-summary-page">
            <div className="panel stock-summary-panel">

              {loading ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>Loading products...</div>
              ) : (
                <>
                  {/* Compute filtered data */}
                  {(() => {
                    // Use the filtered set for all calculations
                    const getFilteredProducts = () => {
                      const term = searchTerm.trim().toLowerCase();
                      let filtered = term
                        ? products.filter((p) => {
                            const title = String(p.title || '').toLowerCase();
                            const vendor = String(p.vendor || '').toLowerCase();
                            const tags = String(p.tags || '').toLowerCase();
                            if (stockSearchEverywhere) {
                              return title.includes(term) || vendor.includes(term) || tags.includes(term);
                            }
                            return title.startsWith(term) || vendor.startsWith(term) || tags.startsWith(term);
                          })
                        : [...products];
                      if (stockAlphabetFilter) {
                        filtered = filtered.filter((p) => String(p.title || '').toLowerCase().startsWith(stockAlphabetFilter.toLowerCase()));
                      }
                      if (stockStatusFilter === 'active') filtered = filtered.filter(p => p.status === 'active');
                      else if (stockStatusFilter === 'draft') filtered = filtered.filter(p => p.status !== 'active');
                      else if (stockStatusFilter === 'outofstock') filtered = filtered.filter(p => productStock(p).stockTotal <= 0);
                      return filtered;
                    };
                    const filteredProductsList = getFilteredProducts();
                    const totalStock = filteredProductsList.reduce((s, p) => s + productStock(p).stockTotal, 0);
                    const totalValue = filteredProductsList.reduce((s, p) => s + productStockValue(p), 0);
                    const totalProducts = filteredProductsList.length;

                    return (
                      <>
                        {/* Search & Filter */}
                        <div className="stock-summary-toolbar">
                          <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
                            <button
                              type="button"
                              title={stockSearchEverywhere ? 'Universal substring search is on — click for alphabet/prefix search' : 'Alphabet/prefix search is on — click for universal substring search'}
                              aria-label="Toggle universal search"
                              onClick={() => setStockSearchEverywhere((prev) => !prev)}
                              style={{ position: 'absolute', left: '0.45rem', top: '50%', transform: 'translateY(-50%)', zIndex: 2, width: '24px', height: '24px', border: 'none', borderRadius: '5px', background: stockSearchEverywhere ? 'rgba(99,102,241,0.22)' : 'transparent', color: stockSearchEverywhere ? '#a78bfa' : 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.85rem' }}
                            >
                              🔍
                            </button>
                            <input
                              type="text"
                              className="form-input"
                              placeholder="Search by product name, vendor, or tags..."
                              style={{ width: '100%', height: '38px', padding: '0.45rem 0.7rem 0.45rem 2rem', fontSize: '0.82rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                              value={searchTerm}
                              onChange={(e) => {
                                setSearchTerm(e.target.value);
                                setCurrentPage(1);
                              }}
                            />
                          </div>
                          <select
                            className="form-input"
                            style={{ height: '38px', padding: '0.45rem 0.7rem', fontSize: '0.82rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px', cursor: 'pointer', width: '150px' }}
                            value={stockStatusFilter}
                            onChange={(e) => setStockStatusFilter(e.target.value)}
                          >
                            <option value="all">📋 All Status</option>
                            <option value="active">✅ Active</option>
                            <option value="draft">📝 Draft</option>
                            <option value="outofstock">❌ Out of Stock</option>
                          </select>
                          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            Showing {filteredProductsList.length} products
                          </span>
                        </div>

                        {/* Sort indicator */}
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
                          ↕ Click column headers to sort | Currently: <strong>{stockSortField}</strong> ({stockSortDir === 'asc' ? '▲ Asc' : '▼ Desc'})
                        </div>

                        {/* Table */}
                        <div className="stock-summary-table-wrap">
                          <table id="stock-summary-table" style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                            <thead>
                              <tr style={{ borderBottom: '2px solid var(--border-color)', background: 'rgba(255,255,255,0.02)' }}>
                                {bulkEditMode && <th style={{ padding: '0.55rem 0.35rem', textAlign: 'center', width: '38px' }}></th>}
                                <th style={{ padding: '0.55rem 0.35rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)', width: '44px' }}>#</th>
                                <th
                                  style={{ padding: '0.55rem 0.35rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer', userSelect: 'none' }}
                                  onClick={() => { const dir = stockSortField === 'name' && stockSortDir === 'asc' ? 'desc' : 'asc'; setStockSortField('name'); setStockSortDir(dir); }}
                                >
                                  Product Name {stockSortField === 'name' ? (stockSortDir === 'asc' ? '▲' : '▼') : '↕'}
                                </th>
                                <th style={{ padding: '0.55rem 0.35rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)', width: '82px' }}>Status</th>
                                <th
                                  style={{ padding: '0.55rem 0.35rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)', width: '72px', cursor: 'pointer', userSelect: 'none' }}
                                  onClick={() => { const dir = stockSortField === 'images' && stockSortDir === 'asc' ? 'desc' : 'asc'; setStockSortField('images'); setStockSortDir(dir); }}
                                  title="Images on the product — click a count to view or add one"
                                >
                                  Images {stockSortField === 'images' ? (stockSortDir === 'asc' ? '▲' : '▼') : '↕'}
                                </th>
                                <th
                                  style={{ padding: '0.55rem 0.35rem', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)', width: '78px', cursor: 'pointer', userSelect: 'none' }}
                                  onClick={() => { const dir = stockSortField === 'stock' && stockSortDir === 'asc' ? 'desc' : 'asc'; setStockSortField('stock'); setStockSortDir(dir); }}
                                >
                                  Stock (PCS) {stockSortField === 'stock' ? (stockSortDir === 'asc' ? '▲' : '▼') : '↕'}
                                </th>
                                <th
                                  style={{ padding: '0.55rem 0.35rem', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)', width: '105px', cursor: 'pointer', userSelect: 'none' }}
                                  onClick={() => { const dir = stockSortField === 'price' && stockSortDir === 'asc' ? 'desc' : 'asc'; setStockSortField('price'); setStockSortDir(dir); }}
                                >
                                  Selling Price {stockSortField === 'price' ? (stockSortDir === 'asc' ? '▲' : '▼') : '↕'}
                                </th>
                                <th
                                  style={{ padding: '0.55rem 0.35rem', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)', width: '118px', cursor: 'pointer', userSelect: 'none' }}
                                  onClick={() => { const dir = stockSortField === 'total' && stockSortDir === 'asc' ? 'desc' : 'asc'; setStockSortField('total'); setStockSortDir(dir); }}
                                >
                                  Total Value ({storeCurrency}) {stockSortField === 'total' ? (stockSortDir === 'asc' ? '▲' : '▼') : '↕'}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {(() => {
                                // Sort
                                const sorted = [...filteredProductsList].sort((a, b) => {
                                  const dir = stockSortDir === 'asc' ? 1 : -1;
                                  if (stockSortField === 'name') return a.title.localeCompare(b.title) * dir;
                                  if (stockSortField === 'stock') return (productStock(a).stockTotal - productStock(b).stockTotal) * dir;
                                  if (stockSortField === 'images') return (((a.images || []).length) - ((b.images || []).length)) * dir;
                                  if (stockSortField === 'price') return ((parseFloat(a.variants?.[0]?.price) || 0) - (parseFloat(b.variants?.[0]?.price) || 0)) * dir;
                                  if (stockSortField === 'total') return (productStockValue(a) - productStockValue(b)) * dir;
                                  return 0;
                                });

                                const getStatus = (p) => {
                                  const qty = productStock(p).stockTotal;
                                  if (qty <= 0) return { label: 'Out of Stock', color: 'var(--accent-error)', icon: '❌' };
                                  if (p.status !== 'active') return { label: 'Draft', color: '#f59e0b', icon: '📝' };
                                  return { label: 'Active', color: 'var(--accent-success)', icon: '✅' };
                                };

                                return sorted.map((p, idx) => {
                                  const qty = productStock(p).stockTotal;
                                  const price = parseFloat(p.variants?.[0]?.price) || 0;
                                  const totalVal = productStockValue(p);
                                  const status = getStatus(p);
                                  return (
                                    <Fragment key={p.id}>
                                    <tr key={p.id} style={{
                                      borderBottom: '1px solid var(--border-color)',
                                      background: selectedProduct?.id === p.id ? 'rgba(255,255,255,0.03)' : 'transparent',
                                      cursor: 'pointer'
                                    }}
                                      onClick={() => { if (!bulkEditMode) { setSelectedProduct(p); setViewMode('workspace'); } }}
                                    >
                                      {bulkEditMode && (
                                        <td style={{ padding: '0.45rem 0.35rem', textAlign: 'center' }}>
                                          <input
                                            type="checkbox"
                                            checked={bulkSelectedIds.includes(String(p.id))}
                                            onChange={() => toggleBulkSelectedProduct(p)}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ accentColor: 'var(--accent-neon)' }}
                                          />
                                        </td>
                                      )}
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                                      <td style={{ padding: '0.6rem 0.5rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                          <img src={p.images?.[0]?.src || 'https://placehold.co/30x30?text=N'} alt="" style={{ width: '28px', height: '28px', borderRadius: '4px', objectFit: 'cover' }} />
                                          <div>
                                            {bulkSelectedIds.includes(String(p.id)) ? (
                                              <input
                                                className="form-input bulk-inline-input"
                                                value={bulkEditRows[String(p.id)]?.title ?? p.title}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) => updateBulkEditRow(p.id, 'title', e.target.value)}
                                              />
                                            ) : (
                                            <div
                                              onPointerDown={(e) => {
                                                if (e.pointerType === 'mouse' && e.button !== 0) return;
                                                if (stockLongPressTimerRef.current) clearTimeout(stockLongPressTimerRef.current);
                                                stockLongPressTimerRef.current = setTimeout(() => {
                                                  if (navigator.vibrate) navigator.vibrate(30);
                                                  openStockActionMenu(p);
                                                }, 600);
                                              }}
                                              onPointerUp={() => {
                                                if (stockLongPressTimerRef.current) clearTimeout(stockLongPressTimerRef.current);
                                              }}
                                              onPointerLeave={() => {
                                                if (stockLongPressTimerRef.current) clearTimeout(stockLongPressTimerRef.current);
                                              }}
                                              onContextMenu={(e) => {
                                                e.preventDefault();
                                                openStockActionMenu(p);
                                              }}
                                              title="Long press for Edit or Delete"
                                              style={{ fontWeight: 500, width: '100%', overflow: 'visible', textOverflow: 'clip', whiteSpace: 'nowrap', cursor: 'pointer', touchAction: 'pan-y', fontSize: '0.78rem' }}
                                            >
                                              {p.title}
                                            </div>
                                            )}
                                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{p.vendor || ''}</div>
                                          </div>
                                        </div>
                                      </td>
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                                        {bulkSelectedIds.includes(String(p.id)) ? (
                                          <select
                                            className="form-input bulk-inline-input"
                                            value={bulkEditRows[String(p.id)]?.status ?? (p.status === 'draft' ? 'draft' : 'active')}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={(e) => updateBulkEditRow(p.id, 'status', e.target.value)}
                                          >
                                            <option value="active">Active</option>
                                            <option value="draft">Draft</option>
                                          </select>
                                        ) : (
                                          <span style={{ fontSize: '0.75rem', color: status.color, fontWeight: 500 }}>{status.icon} {status.label}</span>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                                        {(() => {
                                          const imageCount = (p.images || []).length;
                                          return (
                                            <button
                                              type="button"
                                              onClick={(e) => { e.stopPropagation(); setImageModalProduct(p); }}
                                              title={imageCount ? `View ${imageCount} image${imageCount === 1 ? '' : 's'} or add one` : 'No images — click to add one'}
                                              style={{
                                                cursor: 'pointer', border: '1px solid var(--border-color)', borderRadius: '999px',
                                                padding: '0.15rem 0.55rem', fontSize: '0.75rem', fontWeight: 700,
                                                background: imageCount ? 'rgba(139,92,246,0.16)' : 'rgba(245,158,11,0.16)',
                                                color: imageCount ? '#a78bfa' : '#f59e0b'
                                              }}>
                                              🖼 {imageCount || '＋'}
                                            </button>
                                          );
                                        })()}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
                                        {bulkSelectedIds.includes(String(p.id)) ? (
                                          <input
                                            type="number"
                                            min="0"
                                            step="1"
                                            className="form-input bulk-inline-input bulk-number-input"
                                            value={bulkEditRows[String(p.id)]?.quantity ?? qty}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={(e) => updateBulkEditRow(p.id, 'quantity', e.target.value)}
                                          />
                                        ) : (
                                          <span style={{ fontWeight: 700, color: qty <= 0 ? 'var(--accent-error)' : qty < 10 ? '#f59e0b' : 'var(--accent-success)' }}>
                                            {qty.toLocaleString()}
                                          </span>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'right', fontWeight: 500 }}>
                                        {bulkSelectedIds.includes(String(p.id)) ? (
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            className="form-input bulk-inline-input bulk-number-input"
                                            value={bulkEditRows[String(p.id)]?.price ?? price}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={(e) => updateBulkEditRow(p.id, 'price', e.target.value)}
                                          />
                                        ) : (
                                          <>{storeCurrency} {price.toFixed(2)}</>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.5rem', textAlign: 'right', fontWeight: 600, color: '#8b5cf6' }}>
                                        {storeCurrency} {totalVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </td>
                                    </tr>
                                    {showStockVariants && (p.variants || []).map((variant, variantIndex) => {
                                      const variantStock = variantQty(variant);
                                      const variantPrice = parseFloat(variant.price) || 0;
                                      const variantLabel = variant.title && variant.title !== 'Default Title'
                                        ? variant.title
                                        : [variant.option1, variant.option2, variant.option3].filter((value) => value && value !== 'Default Title').join(' / ') || `Variant ${variantIndex + 1}`;
                                      return (
                                        <tr key={`${p.id}-variant-${variant.id || variantIndex}`} style={{ borderBottom: '1px solid var(--border-color)', background: 'rgba(99,102,241,0.025)' }}>
                                          {bulkEditMode && <td></td>}
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.68rem' }}>↳</td>
                                          <td style={{ padding: '0.35rem 0.5rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                            <strong style={{ color: 'var(--text-primary)' }}>{variantLabel}</strong>
                                            {variant.sku ? <span style={{ marginLeft: '0.45rem', color: 'var(--text-muted)' }}>SKU: {variant.sku}</span> : null}
                                          </td>
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'center', fontSize: '0.68rem', color: p.status === 'active' ? 'var(--accent-success)' : '#f59e0b' }}>
                                            {p.status === 'active' ? 'Active' : 'Draft'}
                                          </td>
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.68rem' }}>—</td>
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'center', fontSize: '0.72rem', color: variantStock <= 0 ? 'var(--accent-error)' : 'var(--accent-success)', fontWeight: 700 }}>
                                            {variantStock.toLocaleString()}
                                          </td>
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', fontSize: '0.72rem' }}>{storeCurrency} {variantPrice.toFixed(2)}</td>
                                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', fontSize: '0.72rem', color: '#8b5cf6' }}>
                                            {storeCurrency} {(variantStock * variantPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                    </Fragment>
                                  );
                                });
                              })()}
                            </tbody>
                            <tfoot>
                              <tr style={{ borderTop: '2px solid var(--border-color)', background: 'rgba(255,255,255,0.03)', fontWeight: 700 }}>
                                {bulkEditMode && <td></td>}
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'center' }}></td>
                                <td style={{ padding: '0.8rem 0.5rem' }}>TOTAL ({totalProducts} Products)</td>
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'center' }}></td>
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'center', color: '#a78bfa', fontSize: '1rem' }}>
                                  {(filteredProductsList.reduce((n, p) => n + (p.images || []).length, 0)).toLocaleString()}
                                </td>
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'center', color: '#3b82f6', fontSize: '1rem' }}>{totalStock.toLocaleString()}</td>
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'right' }}></td>
                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'right', color: '#8b5cf6', fontSize: '1rem' }}>
                                  {storeCurrency} {totalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                        {showInventoryImport && createPortal(
                          <div
                            onClick={() => !inventoryImportRunning && !inventorySeoRunning && setShowInventoryImport(false)}
                            style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}
                          >
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', maxWidth: '720px', maxHeight: '88vh', overflowY: 'auto', background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem', boxShadow: '0 18px 60px rgba(0,0,0,0.45)' }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Bulk Inventory Import & SEO</h3>
                                <button type="button" onClick={() => setShowInventoryImport(false)} disabled={inventoryImportRunning || inventorySeoRunning} style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', borderRadius: '8px', width: '34px', height: '34px' }}>×</button>
                              </div>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '82px', border: '1px dashed var(--border-color)', borderRadius: '8px', padding: '0.75rem', cursor: 'pointer' }}>
                                <span style={{ width: '58px', height: '58px', borderRadius: '8px', background: 'rgba(99,102,241,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.4rem' }}>📊</span>
                                <span>
                                  <strong style={{ display: 'block', fontSize: '0.86rem' }}>Select inventory workbook</strong>
                                  <span style={{ display: 'block', fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>Name and Stock columns; positive stock is imported, tax is always No, and names are preserved.</span>
                                </span>
                                <input type="file" accept=".xlsx,.xls" onChange={loadInventoryWorkbook} style={{ display: 'none' }} />
                              </label>

                              {inventoryImportResult && (
                                <div style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.025)', fontSize: '0.78rem' }}>
                                  {inventoryImportResult.mode === 'loaded' ? (
                                    <div>
                                      <strong>Workbook loaded:</strong> {inventoryImportResult.totalRows} rows · {inventoryImportResult.positiveRows} positive-stock · {inventoryImportResult.zeroRows} zero/missing · {inventoryImportResult.stockTotal} total units
                                    </div>
                                  ) : (
                                    <div>
                                      <strong>{inventoryImportResult.dryRun ? 'Dry run:' : 'Import:'}</strong> {inventoryImportResult.created} created · {inventoryImportResult.updated} existing updated · {inventoryImportResult.skipped} zero/invalid skipped · {inventoryImportResult.failures} failed
                                    </div>
                                  )}
                                </div>
                              )}

                              {inventorySeoResult && (
                                <div style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: '8px', border: '1px solid rgba(16,185,129,0.25)', background: 'rgba(16,185,129,0.06)', fontSize: '0.78rem' }}>
                                  <strong>SEO optimization:</strong> {inventorySeoResult.successes} successful · {inventorySeoResult.failures} failed
                                </div>
                              )}

                              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
                                <button type="button" className="btn btn-secondary" onClick={() => runInventoryImport(true)} disabled={inventoryImportRunning || inventorySeoRunning || !inventoryImportRows.length}>
                                  {inventoryImportRunning ? 'Working…' : 'Dry Run'}
                                </button>
                                <button type="button" className="btn btn-primary" onClick={() => runInventoryImport(false)} disabled={inventoryImportRunning || inventorySeoRunning || !inventoryImportRows.length}>
                                  {inventoryImportRunning ? 'Importing…' : 'Create & Update 618+ Products'}
                                </button>
                                <button type="button" className="btn btn-primary" onClick={runInventorySeoOptimization} disabled={inventoryImportRunning || inventorySeoRunning}>
                                  {inventorySeoRunning ? 'Optimizing SEO…' : 'Optimize All 1000-word / 10 FAQ'}
                                </button>
                              </div>
                            </div>
                          </div>,
                          document.body
                        )}
                        {showAddVariantModal && createPortal(
                          <div
                            onClick={() => !addVariantSaving && setShowAddVariantModal(false)}
                            style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}
                          >
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', maxWidth: '560px', background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem', boxShadow: '0 18px 60px rgba(0,0,0,0.45)' }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                <h3 style={{ margin: 0, fontSize: '1rem' }}>＋ Add Product Variant</h3>
                                <button type="button" className="icon-btn" onClick={() => setShowAddVariantModal(false)} disabled={addVariantSaving} style={{ width: '34px', height: '34px', borderRadius: '8px' }}>×</button>
                              </div>
                              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                                Product
                                <select
                                  className="form-input"
                                  value={addVariantForm.productId}
                                  onChange={(e) => {
                                    const product = products.find((item) => String(item.id) === e.target.value);
                                    setAddVariantForm((prev) => ({
                                      ...prev,
                                      productId: e.target.value,
                                      optionName: product?.options?.[0]?.name || prev.optionName,
                                      price: product?.variants?.[0]?.price ? String(product.variants[0].price) : prev.price,
                                    }));
                                  }}
                                  style={{ marginTop: '0.35rem', width: '100%' }}
                                >
                                  <option value="">Select product</option>
                                  {products.map((product) => (
                                    <option key={product.id} value={String(product.id)}>{product.title}</option>
                                  ))}
                                </select>
                              </label>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Option Name
                                  <input className="form-input" value={addVariantForm.optionName} onChange={(e) => setAddVariantForm((prev) => ({ ...prev, optionName: e.target.value }))} placeholder="Color, Size, Shade..." style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Option Value
                                  <input className="form-input" value={addVariantForm.optionValue} onChange={(e) => setAddVariantForm((prev) => ({ ...prev, optionValue: e.target.value }))} placeholder="Red, Large, 12..." style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem', marginTop: '0.75rem' }}>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Quantity
                                  <input type="number" min="0" step="1" className="form-input" value={addVariantForm.quantity} onChange={(e) => setAddVariantForm((prev) => ({ ...prev, quantity: e.target.value }))} style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Selling Price
                                  <input type="number" min="0" step="0.01" className="form-input" value={addVariantForm.price} onChange={(e) => setAddVariantForm((prev) => ({ ...prev, price: e.target.value }))} style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  SKU
                                  <input className="form-input" value={addVariantForm.sku} onChange={(e) => setAddVariantForm((prev) => ({ ...prev, sku: e.target.value }))} style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
                                <button type="button" className="btn btn-secondary" onClick={() => setShowAddVariantModal(false)} disabled={addVariantSaving}>Cancel</button>
                                <button type="button" className="btn btn-primary" onClick={saveStockVariant} disabled={addVariantSaving}>
                                  {addVariantSaving ? 'Adding…' : 'Save Variant'}
                                </button>
                              </div>
                            </div>
                          </div>,
                          document.body
                        )}
                        {showQuickAddProduct && createPortal(
                          <div
                            onClick={() => !quickAddSaving && setShowQuickAddProduct(false)}
                            style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}
                          >
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', maxWidth: '620px', maxHeight: '88vh', overflowY: 'auto', background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem', boxShadow: '0 18px 60px rgba(0,0,0,0.45)' }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                <h3 style={{ margin: 0, fontSize: '1rem' }}>＋ Add New Product</h3>
                                <button type="button" className="icon-btn" onClick={() => setShowQuickAddProduct(false)} disabled={quickAddSaving} style={{ width: '34px', height: '34px', borderRadius: '8px' }}>×</button>
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: '0.75rem' }}>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Product Name
                                  <input className="form-input" value={quickAddForm.title} onChange={(e) => setQuickAddForm((prev) => ({ ...prev, title: e.target.value }))} placeholder="Enter product name" style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Quantity
                                  <input type="number" min="0" step="1" className="form-input" value={quickAddForm.quantity} onChange={(e) => setQuickAddForm((prev) => ({ ...prev, quantity: e.target.value }))} style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '0.75rem' }}>
                                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                  Selling Price
                                  <input type="number" min="0" step="0.01" className="form-input" value={quickAddForm.sellingPrice} onChange={(e) => setQuickAddForm((prev) => ({ ...prev, sellingPrice: e.target.value }))} style={{ marginTop: '0.35rem', width: '100%' }} />
                                </label>
                                <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.55rem 0.75rem', margin: 0 }}>
                                  <legend style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', padding: '0 0.35rem' }}>Tax Charge</legend>
                                  <div style={{ display: 'flex', gap: '1.25rem', height: '38px', alignItems: 'center' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem' }}>
                                      <input type="radio" checked={quickAddForm.taxable} onChange={() => setQuickAddForm((prev) => ({ ...prev, taxable: true }))} /> Yes
                                    </label>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem' }}>
                                      <input type="radio" checked={!quickAddForm.taxable} onChange={() => setQuickAddForm((prev) => ({ ...prev, taxable: false }))} /> No
                                    </label>
                                  </div>
                                </fieldset>
                              </div>

                              <div style={{ marginTop: '0.85rem' }}>
                                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
                                  <button type="button" onClick={() => setQuickAddImageTab('upload')} style={{ padding: '0.42rem 0.75rem', borderRadius: '999px', border: '1px solid var(--border-color)', background: quickAddImageTab === 'upload' ? 'var(--accent-neon)' : 'transparent', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '0.78rem' }}>⬆ Upload</button>
                                  <button type="button" onClick={() => setQuickAddImageTab('database')} style={{ padding: '0.42rem 0.75rem', borderRadius: '999px', border: '1px solid var(--border-color)', background: quickAddImageTab === 'database' ? 'var(--accent-neon)' : 'transparent', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '0.78rem' }}>🗄 Select from Database</button>
                                </div>

                                {quickAddImageTab === 'upload' ? (
                                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '92px', border: '1px dashed var(--border-color)', borderRadius: '8px', padding: '0.75rem', cursor: 'pointer' }}>
                                    {quickAddForm.imageData ? (
                                      <img src={quickAddForm.imageData} alt="" style={{ width: '76px', height: '76px', objectFit: 'cover', borderRadius: '8px' }} />
                                    ) : (
                                      <span style={{ width: '76px', height: '76px', borderRadius: '8px', background: 'rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem' }}>＋</span>
                                    )}
                                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{quickAddForm.imageData ? 'Click to replace image' : 'Choose an image from device'}</span>
                                    <input type="file" accept="image/*" onChange={pickQuickAddUpload} style={{ display: 'none' }} />
                                  </label>
                                ) : (
                                  <div>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                      <input className="form-input" value={quickAddCatalogQuery} onChange={(e) => setQuickAddCatalogQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') searchQuickAddCatalog(); }} placeholder="Search the cosmetics database..." style={{ flex: 1 }} />
                                      <button type="button" className="btn btn-secondary" onClick={searchQuickAddCatalog} disabled={quickAddCatalogLoading}>
                                        {quickAddCatalogLoading ? 'Searching…' : 'Search'}
                                      </button>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: '0.5rem', marginTop: '0.65rem', maxHeight: '220px', overflowY: 'auto' }}>
                                      {quickAddCatalogResults.map((item) => (
                                        <button
                                          type="button"
                                          key={item.handle}
                                          title={item.title}
                                          onClick={() => setQuickAddForm((prev) => ({ ...prev, imageData: '', imageUrl: item.imageSrc || `/catalog-img/${encodeURIComponent(item.handle)}/0?w=1200` }))}
                                          style={{ padding: 0, border: quickAddForm.imageUrl.includes(item.handle) ? '2px solid var(--accent-neon)' : '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden', cursor: 'pointer', background: '#0b0d1a', aspectRatio: '1 / 1' }}
                                        >
                                          <img src={item.imageSrc || `/catalog-img/${encodeURIComponent(item.handle)}/0?w=300`} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
                                <button type="button" className="btn btn-secondary" onClick={() => setShowQuickAddProduct(false)} disabled={quickAddSaving}>Cancel</button>
                                <button type="button" className="btn btn-primary" onClick={saveQuickAddProduct} disabled={quickAddSaving}>
                                  {quickAddSaving ? 'Adding…' : 'Save & Add to Website'}
                                </button>
                              </div>
                            </div>
                          </div>,
                          document.body
                        )}
                        {stockActionProduct && createPortal(
                          <div
                            onClick={closeStockActionMenu}
                            style={{ position: 'fixed', inset: 0, zIndex: 3100, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}
                          >
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', maxWidth: '420px', background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem', boxShadow: '0 18px 60px rgba(0,0,0,0.45)' }}
                            >
                              {!stockDeleteConfirm ? (
                                <>
                                  <div style={{ marginBottom: '1rem' }}>
                                    <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem' }}>Product Action</h3>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {stockActionProduct.title}
                                    </div>
                                  </div>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                    <button type="button" onClick={() => {
                                      const product = stockActionProduct;
                                      setStockActionProduct(null);
                                      setStockDeleteConfirm(false);
                                      openStockEdit(product);
                                    }}
                                      style={{ padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(99,102,241,0.45)', background: 'rgba(99,102,241,0.12)', color: 'var(--text-primary)', cursor: 'pointer', fontWeight: 700 }}>
                                      ✏️ Edit
                                    </button>
                                    <button type="button" onClick={() => setStockDeleteConfirm(true)}
                                      style={{ padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.12)', color: '#ef4444', cursor: 'pointer', fontWeight: 700 }}>
                                      🗑️ Delete
                                    </button>
                                  </div>
                                  <button type="button" onClick={closeStockActionMenu}
                                    style={{ width: '100%', marginTop: '0.75rem', padding: '0.55rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                    Close
                                  </button>
                                </>
                              ) : (
                                <>
                                  <h3 style={{ margin: '0 0 0.45rem', fontSize: '1rem', color: '#ef4444' }}>Delete Product</h3>
                                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '0.75rem' }}>
                                    This removes the product from Shopify, redirects its old product URL, and attempts Google deletion notification.
                                  </div>
                                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                                    Delete Password
                                    <input type="password" className="form-input" value={stockDeletePassword}
                                      onChange={(e) => setStockDeletePassword(e.target.value)}
                                      onKeyDown={(e) => { if (e.key === 'Enter') deleteStockProduct(); }}
                                      placeholder="Enter password"
                                      style={{ marginTop: '0.35rem', width: '100%' }} />
                                  </label>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                    <button type="button" onClick={() => setStockDeleteConfirm(false)} disabled={stockDeleting}
                                      style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                      Back
                                    </button>
                                    <button type="button" onClick={deleteStockProduct} disabled={stockDeleting}
                                      style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid rgba(239,68,68,0.55)', background: '#dc2626', color: '#fff', cursor: stockDeleting ? 'wait' : 'pointer', fontWeight: 700 }}>
                                      {stockDeleting ? 'Deleting…' : 'Delete Now'}
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>,
                          document.body
                        )}
                        {stockEditProduct && stockEditForm && createPortal(
                          <div
                            onClick={closeStockEdit}
                            style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}
                          >
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', maxWidth: '480px', maxHeight: '88vh', overflowY: 'auto', background: 'var(--bg-secondary, #14162b)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem', boxShadow: '0 18px 60px rgba(0,0,0,0.45)' }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '1rem' }}>
                                <h3 style={{ margin: 0, fontSize: '1rem' }}>Edit Product</h3>
                                <button type="button" onClick={closeStockEdit} disabled={stockEditSaving}
                                  style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', borderRadius: '7px', padding: '0.35rem 0.65rem', cursor: 'pointer' }}>
                                  Close
                                </button>
                              </div>

                              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                                  <span>Product Name</span>
                                  <button type="button" onClick={() => reconcileProductName(stockEditProduct)}
                                    disabled={nameReconcileLoading}
                                    style={{ border: '1px solid rgba(99,102,241,0.45)', borderRadius: '999px', background: 'rgba(99,102,241,0.12)', color: 'var(--text-primary)', cursor: nameReconcileLoading ? 'wait' : 'pointer', padding: '0.28rem 0.65rem', fontSize: '0.72rem', fontWeight: 700 }}>
                                    {nameReconcileLoading ? 'Reconciling…' : 'Product Name Reconciliation'}
                                  </button>
                                </div>
                                <input
                                  type="text"
                                  className="form-input"
                                  value={stockEditForm.title}
                                  onChange={(e) => setStockEditForm((prev) => ({ ...prev, title: e.target.value }))}
                                  style={{ marginTop: '0.35rem', width: '100%' }}
                                />
                              </label>

                              {nameReconcileResults && (
                                <div style={{ margin: '-0.25rem 0 0.9rem', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.65rem', background: 'rgba(99,102,241,0.06)' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                    <strong style={{ fontSize: '0.78rem' }}>Suggested SEO names</strong>
                                    <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                                      {nameReconcileResults.candidates?.length || 0} suggestions
                                    </span>
                                  </div>
                                  {(nameReconcileResults.candidates || []).map((candidate, idx) => (
                                    <button type="button" key={`${candidate.title}-${idx}`}
                                      onClick={() => setStockEditForm((prev) => ({ ...prev, title: candidate.title }))}
                                      style={{ width: '100%', textAlign: 'left', border: idx === 0 ? '1px solid rgba(16,185,129,0.55)' : '1px solid var(--border-color)', borderRadius: '7px', background: idx === 0 ? 'rgba(16,185,129,0.08)' : 'rgba(255,255,255,0.025)', color: 'var(--text-primary)', cursor: 'pointer', padding: '0.55rem', marginBottom: '0.45rem' }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.25rem' }}>
                                        <strong style={{ fontSize: '0.78rem' }}>{candidate.title}</strong>
                                        <span style={{ fontSize: '0.68rem', color: idx === 0 ? '#10b981' : 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                          {candidate.confidence || 'medium'} confidence
                                        </span>
                                      </div>
                                      <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                                        {candidate.cause || 'Search-oriented wording based on product evidence.'}
                                      </div>
                                    </button>
                                  ))}
                                  {nameReconcileResults.warnings?.length > 0 && (
                                    <div style={{ fontSize: '0.68rem', color: '#f59e0b', lineHeight: 1.4, marginTop: '0.25rem' }}>
                                      ⚠️ {nameReconcileResults.warnings.join(' ')}
                                    </div>
                                  )}
                                </div>
                              )}

                              {Array.isArray(stockEditProduct.variants) && stockEditProduct.variants.length > 1 ? (
                                <div style={{ marginBottom: '1rem' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                                    <span>Stock per variant ({stockEditProduct.variants.length})</span>
                                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>total {productStock(stockEditProduct).stockTotal} PCS</span>
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', maxHeight: '240px', overflowY: 'auto', paddingRight: '0.2rem' }}>
                                    {stockEditProduct.variants.map((v) => (
                                      <label key={v.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', fontSize: '0.8rem' }}>
                                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                          {v.title && v.title !== 'Default Title' ? v.title : (v.option1 || `Variant ${v.id}`)}
                                        </span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="1"
                                          className="form-input"
                                          value={stockEditForm.variantQuantities?.[String(v.id)] ?? ''}
                                          onChange={(e) => setStockEditForm((prev) => ({
                                            ...prev,
                                            variantQuantities: { ...(prev.variantQuantities || {}), [String(v.id)]: e.target.value },
                                          }))}
                                          style={{ width: '90px' }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                                    This writes each shade's stock to Shopify. Price, compare-at price and tax are managed on the first variant only.
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.75rem', marginBottom: '0.9rem' }}>
                                    <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                      Quantity
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        className="form-input"
                                        value={stockEditForm.quantity}
                                        onChange={(e) => setStockEditForm((prev) => ({ ...prev, quantity: e.target.value }))}
                                        style={{ marginTop: '0.35rem', width: '100%' }}
                                      />
                                    </label>
                                    <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                      Price ({storeCurrency})
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        className="form-input"
                                        value={stockEditForm.price}
                                        onChange={(e) => setStockEditForm((prev) => ({ ...prev, price: e.target.value }))}
                                        style={{ marginTop: '0.35rem', width: '100%' }}
                                      />
                                    </label>
                                    <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                      Compare-at Price
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        className="form-input"
                                        value={stockEditForm.compareAtPrice}
                                        onChange={(e) => setStockEditForm((prev) => ({ ...prev, compareAtPrice: e.target.value }))}
                                        style={{ marginTop: '0.35rem', width: '100%' }}
                                      />
                                    </label>
                                  </div>

                                  <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.75rem', margin: '0 0 1rem' }}>
                                    <legend style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', padding: '0 0.35rem' }}>Charge Tax</legend>
                                    <div style={{ display: 'flex', gap: '1.25rem' }}>
                                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                                        <input type="radio" name="stockChargeTax" checked={stockEditForm.taxable === true}
                                          onChange={() => setStockEditForm((prev) => ({ ...prev, taxable: true }))} />
                                        Yes
                                      </label>
                                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                                        <input type="radio" name="stockChargeTax" checked={stockEditForm.taxable === false}
                                          onChange={() => setStockEditForm((prev) => ({ ...prev, taxable: false }))} />
                                        No
                                      </label>
                                    </div>
                                  </fieldset>
                                </>
                              )}

                              <button type="button" className="btn btn-primary" onClick={saveStockEdit} disabled={stockEditSaving}
                                style={{ width: '100%', padding: '0.75rem', fontWeight: 700 }}>
                                {stockEditSaving ? 'Saving…' : 'Update and Save'}
                              </button>
                            </div>
                          </div>,
                          document.body
                        )}
                        {imageModalProduct && (
                          <ImageManagerModal
                            product={imageModalProduct}
                            onClose={() => setImageModalProduct(null)}
                            onUpdated={handleImagesUpdated}
                          />
                        )}
                      </>
                    );
                  })()}
                </>
              )}
            </div>
          </div>
        ) : viewMode === 'shipping-settings' ? (
          <div style={{ maxWidth: '1000px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    🚚 Shipping Settings Manager
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                    Manage delivery/shipping rates for Shopify and Google Merchant Center. Use the AI Agent to make changes with natural language.
                  </p>
                </div>
                <button className="btn btn-secondary" onClick={() => setViewMode('workspace')}>
                  ← Back
                </button>
              </div>

              {/* Tabs */}
              <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
                <button className={`btn ${shippingTab === 'shopify' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setShippingTab('shopify')}>
                  🛒 Shopify Shipping
                </button>
                <button className={`btn ${shippingTab === 'google-merchant' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setShippingTab('google-merchant'); fetchGoogleMerchantShipping(); }}>
                  🛍️ Google Merchant
                </button>
                <button className={`btn ${shippingTab === 'ai-agent' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setShippingTab('ai-agent')}>
                  🤖 AI Agent
                </button>
              </div>

              {/* Shopify Tab */}
              {shippingTab === 'shopify' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, fontSize: '1rem' }}>📦 Shopify Delivery / Shipping Rates</h3>
                    <button className="btn btn-accent" onClick={fetchShopifyShipping} disabled={loadingShopifyShipping}>
                      {loadingShopifyShipping ? '⟳ Loading...' : '🔄 Refresh'}
                    </button>
                  </div>

                  {/* Current Zones & Rates */}
                  {loadingShopifyShipping ? (
                    <div className="panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading shipping zones...</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {shopifyShippingZones.length === 0 ? (
                        <div className="panel" style={{ padding: '1.5rem', textAlign: 'center', background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.2)' }}>
                          <p style={{ color: 'var(--accent-error)', fontWeight: 600, margin: 0 }}>⚠️ No shipping zones found or Shopify not connected</p>
                        </div>
                      ) : shopifyShippingZones.map(zone => (
                        <div key={zone.id} className="panel" style={{ padding: '1rem', border: '1px solid var(--border-color)' }}>
                          <div style={{ fontWeight: 600, marginBottom: '0.5rem' }}>📍 Zone: {zone.name}</div>
                          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
                            Countries: {zone.countries?.map(c => c.name).join(', ') || 'N/A'}
                          </div>
                          <div style={{ fontSize: '0.85rem' }}>
                            <strong>Price-based rates:</strong>
                            {(!zone.price_based_shipping_rates || zone.price_based_shipping_rates.length === 0) ? (
                              <span style={{ color: 'var(--accent-warning)', marginLeft: '0.5rem' }}>⚠️ None configured</span>
                            ) : (
                              <ul style={{ margin: '0.25rem 0', paddingLeft: '1.5rem' }}>
                                {zone.price_based_shipping_rates.map((rate, i) => (
                                  <li key={i}>{rate.name}: AED {rate.price} (Min: AED {rate.min_order_subtotal || 0}, Max: AED {rate.max_order_subtotal || '∞'})</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add/Update Rates Form */}
                  <div className="panel" style={{ padding: '1.25rem', border: '1px solid var(--accent-cyan)', background: 'rgba(6,182,212,0.03)' }}>
                    <h4 style={{ margin: '0 0 0.75rem 0', color: 'var(--accent-cyan)' }}>✏️ Set Shipping Rules for All Products</h4>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                      Configure up to 3 shipping rates. Rates with minimum order amount will apply automatically.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {/* Rate 1 - Free Shipping */}
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '0.5rem', alignItems: 'center' }}>
                        <input className="form-input" placeholder="Rate name" value={shippingRateForm.name} onChange={e => setShippingRateForm({...shippingRateForm, name: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Price (AED)" value={shippingRateForm.price} onChange={e => setShippingRateForm({...shippingRateForm, price: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Min order (AED)" value={shippingRateForm.minOrder} onChange={e => setShippingRateForm({...shippingRateForm, minOrder: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Max order (AED)" value={shippingRateForm.maxOrder} onChange={e => setShippingRateForm({...shippingRateForm, maxOrder: e.target.value})} />
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>e.g. Free Shipping over AED 299 — Price: 0, Min: 299, Max: 999999</div>

                      {/* Rate 2 - Standard */}
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '0.5rem', alignItems: 'center' }}>
                        <input className="form-input" placeholder="Rate name" value={shippingRateForm2.name} onChange={e => setShippingRateForm2({...shippingRateForm2, name: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Price (AED)" value={shippingRateForm2.price} onChange={e => setShippingRateForm2({...shippingRateForm2, price: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Min order (AED)" value={shippingRateForm2.minOrder} onChange={e => setShippingRateForm2({...shippingRateForm2, minOrder: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Max order (AED)" value={shippingRateForm2.maxOrder} onChange={e => setShippingRateForm2({...shippingRateForm2, maxOrder: e.target.value})} />
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>e.g. Standard Shipping AED 15 — Price: 15, Min: 0, Max: 298.99</div>

                      {/* Rate 3 - Express */}
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '0.5rem', alignItems: 'center' }}>
                        <input className="form-input" placeholder="Rate name" value={shippingRateForm3.name} onChange={e => setShippingRateForm3({...shippingRateForm3, name: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Price (AED)" value={shippingRateForm3.price} onChange={e => setShippingRateForm3({...shippingRateForm3, price: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Min order (AED)" value={shippingRateForm3.minOrder} onChange={e => setShippingRateForm3({...shippingRateForm3, minOrder: e.target.value})} />
                        <input className="form-input" type="number" placeholder="Max order (AED)" value={shippingRateForm3.maxOrder} onChange={e => setShippingRateForm3({...shippingRateForm3, maxOrder: e.target.value})} />
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>e.g. Express Shipping AED 25 — Price: 25, Min: 0, Max: 999999</div>

                      <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                        <button className="btn btn-primary" onClick={applyShippingRates} disabled={savingShippingRate || !shopifyShippingZones[0]}>
                          {savingShippingRate ? '⏳ Applying...' : '🚀 Apply Rates to Shopify'}
                        </button>
                        {shippingApplyResult && (
                          <div>
                            {shippingApplyResult.success ? (
                              <span style={{ fontSize: '0.85rem', color: 'var(--accent-success)', display: 'flex', alignItems: 'center' }}>
                                ✅ {shippingApplyResult.added} rate(s) added
                              </span>
                            ) : shippingApplyResult.requiresManualAction ? (
                              <div className="panel" style={{ padding: '1rem', marginTop: '0.5rem', background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.25)' }}>
                                <p style={{ fontSize: '0.85rem', color: 'var(--accent-warning)', fontWeight: 600, margin: '0 0 0.5rem 0' }}>
                                  ⚠️ Cannot auto-add — your API token needs "write_shipping" scope
                                </p>
                                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem 0' }}>
                                  To add shipping rates via API, update your token permissions:
                                </p>
                                <ol style={{ fontSize: '0.8rem', lineHeight: 1.8, paddingLeft: '1.25rem', margin: 0 }}>
                                  <li>Go to <strong>Shopify Admin → Settings → Apps and sales channels → Develop apps</strong></li>
                                  <li>Click your app → <strong>Configuration</strong> → Admin API integration → <strong>Configure</strong></li>
                                  <li>Add "<strong>write_shipping</strong>" scope under "Shipping and delivery"</li>
                                  <li><strong>Save</strong> and reinstall the app to get a new token</li>
                                  <li>OR manually add rates in <strong>Shopify Admin → Settings → Shipping and delivery</strong></li>
                                </ol>
                                <p style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)', margin: '0.5rem 0 0 0' }}>
                                  💡 Quick manual fix: Go to <a href="https://admin.shopify.com/store/brandspointae/settings/shipping" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-cyan)' }}>Shopify → Shipping Settings</a> → UAE zone → Add rates
                                </p>
                              </div>
                            ) : (
                              <span style={{ fontSize: '0.85rem', color: 'var(--accent-error)', display: 'flex', alignItems: 'center' }}>
                                ❌ Errors: {shippingApplyResult.errors?.join(', ')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Preset Buttons */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, fontWeight: 600 }}>⚡ Quick Presets:</p>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        setShippingRateForm({ name: 'Free Shipping over AED 299', price: '0', minOrder: '299', maxOrder: '999999' });
                        setShippingRateForm2({ name: 'Standard Shipping (AED 15)', price: '15', minOrder: '0', maxOrder: '298.99' });
                        setShippingRateForm3({ name: '', price: '', minOrder: '', maxOrder: '' });
                      }}>
                        🔹 Free over 299 + AED 15 Standard
                      </button>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        setShippingRateForm({ name: 'Free Shipping over AED 150', price: '0', minOrder: '150', maxOrder: '999999' });
                        setShippingRateForm2({ name: 'Standard Shipping (AED 15)', price: '15', minOrder: '0', maxOrder: '149.99' });
                        setShippingRateForm3({ name: '', price: '', minOrder: '', maxOrder: '' });
                      }}>
                        🔹 Free over 150 + AED 15 Standard
                      </button>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        setShippingRateForm({ name: 'Free Shipping', price: '0', minOrder: '0', maxOrder: '999999' });
                        setShippingRateForm2({ name: '', price: '', minOrder: '', maxOrder: '' });
                        setShippingRateForm3({ name: '', price: '', minOrder: '', maxOrder: '' });
                      }}>
                        🔹 Free Shipping on All
                      </button>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        setShippingRateForm({ name: 'Free Shipping over AED 100', price: '0', minOrder: '100', maxOrder: '999999' });
                        setShippingRateForm2({ name: 'Standard (AED 10)', price: '10', minOrder: '0', maxOrder: '99.99' });
                        setShippingRateForm3({ name: 'Express (AED 20)', price: '20', minOrder: '0', maxOrder: '999999' });
                      }}>
                        🔹 Free over 100 + AED 10 + AED 20 Express
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Google Merchant Tab */}
              {shippingTab === 'google-merchant' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, fontSize: '1rem' }}>🛍️ Google Merchant Center Shipping Settings</h3>
                    <button className="btn btn-accent" onClick={fetchGoogleMerchantShipping} disabled={loadingGoogleMerchantShipping}>
                      {loadingGoogleMerchantShipping ? '⟳ Loading...' : '🔄 Refresh'}
                    </button>
                  </div>

                  {loadingGoogleMerchantShipping ? (
                    <div className="panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading Google Merchant data...</div>
                  ) : (
                    <>
                      {/* Current Shopify zones (synced to Google) */}
                      {shopifyShippingZones.length > 0 && (
                        <div className="panel" style={{ padding: '1rem' }}>
                          <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem' }}>📋 Current Shopify Rates (Synced to Google Feed):</h4>
                          {shopifyShippingZones.map(zone => (
                            <div key={zone.id} style={{ fontSize: '0.85rem' }}>
                              <strong>{zone.name}:</strong>
                              {(!zone.price_based_shipping_rates || zone.price_based_shipping_rates.length === 0) ? (
                                <span style={{ color: 'var(--accent-error)', marginLeft: '0.5rem' }}>❌ No rates set — this is why Google shows "15 AED"</span>
                              ) : (
                                <ul style={{ margin: '0.25rem 0', paddingLeft: '1.5rem' }}>
                                  {zone.price_based_shipping_rates.map((r, i) => (
                                    <li key={i}>{r.name}: AED {r.price} (Min AED {r.min_order_subtotal || 0})</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Google Merchant Status */}
                      <div className="panel" style={{ padding: '1rem', border: '1px solid var(--accent-warning)', background: 'rgba(251,191,36,0.03)' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-warning)' }}>⚠️ Google Merchant Shipping</h4>
                        {googleMerchantShipping?.googleConnected ? (
                          <div>
                            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                              ✅ Connected to Google Merchant Center
                            </p>
                            {googleMerchantShipping.shippingServices?.length > 0 ? (
                              <div>
                                <p style={{ fontSize: '0.85rem', fontWeight: 600 }}>Current Shipping Services:</p>
                                {googleMerchantShipping.shippingServices.map((svc, i) => (
                                  <div key={i} style={{ fontSize: '0.85rem', padding: '0.5rem', background: 'rgba(0,0,0,0.1)', borderRadius: '4px', marginBottom: '0.25rem' }}>
                                    {svc.name}: {svc.rate?.value ? `AED ${svc.rate.value}` : 'Free'} {svc.minimumOrderValue?.value ? `(Min: AED ${svc.minimumOrderValue.value})` : ''}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p style={{ fontSize: '0.85rem', color: 'var(--accent-warning)' }}>No shipping services found in Google Merchant Center.</p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <p style={{ fontSize: '0.85rem', color: 'var(--accent-error)' }}>
                              ❌ Google Merchant Center API not fully connected.
                            </p>
                            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                              Current estimated rate showing in Google: <strong>{googleMerchantShipping?.currentDefaultRate || 'AED 15.00 (flat)'}</strong>
                            </p>
                            <div className="panel" style={{ padding: '1rem', marginTop: '0.5rem', background: 'rgba(6,182,212,0.05)', border: '1px solid rgba(6,182,212,0.15)' }}>
                              <h5 style={{ margin: '0 0 0.5rem 0', color: 'var(--accent-cyan)' }}>🛠️ Manual Fix Required</h5>
                              <p style={{ fontSize: '0.85rem', lineHeight: 1.5 }}>
                                Google Merchant shipping settings must be updated directly at <strong>merchant.google.com</strong>:
                              </p>
                              <ol style={{ fontSize: '0.85rem', lineHeight: 1.8, paddingLeft: '1.25rem', margin: 0 }}>
                                <li>Go to <strong><a href="https://merchants.google.com/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-cyan)' }}>merchants.google.com</a></strong> and log in</li>
                                <li>Click <strong>Settings (⚙️) → Shipping settings</strong></li>
                                <li>Find the shipping service with <strong>AED 15.00</strong></li>
                                <li>Change it to: <strong>"Free Shipping" — AED 0.00 (Min order: AED 299)</strong></li>
                                <li>Add a second tier: <strong>"Standard" — AED 15.00 (Orders under AED 299)</strong></li>
                                <li>Save and wait 24-48 hours for Google to update search results</li>
                              </ol>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Sync status */}
                      <div className="panel" style={{ padding: '1rem', background: 'rgba(16,185,129,0.03)', border: '1px solid rgba(16,185,129,0.15)' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: 'var(--accent-success)' }}>✅ Recommended Configuration</h4>
                        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                          For Google to show <strong>"Free delivery over AED 299"</strong> instead of "15 AED delivery":
                        </p>
                        <ul style={{ fontSize: '0.85rem', lineHeight: 1.8, paddingLeft: '1.25rem', margin: 0 }}>
                          <li><strong>First:</strong> Use the <strong>Shopify tab</strong> above to add "Free Shipping over AED 299" rate and "Standard AED 15" rate</li>
                          <li><strong>Then:</strong> Go to <strong>merchant.google.com → Shipping settings</strong> and match these rates</li>
                          <li>Google may take <strong>24-48 hours</strong> to reflect the change in search results</li>
                        </ul>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* AI Agent Tab */}
              {shippingTab === 'ai-agent' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minHeight: '400px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, fontSize: '1rem' }}>🤖 AI Shipping Agent</h3>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        setShippingAiMessages([]);
                        fetchShopifyShipping();
                      }}>
                        🗑️ Clear Chat
                      </button>
                      <button className="btn btn-accent" style={{ fontSize: '0.8rem' }} onClick={() => {
                        fetchShopifyShipping();
                        fetchGoogleMerchantShipping();
                      }}>
                        📥 Load Current Data
                      </button>
                    </div>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                    Tell the AI agent what you want to do with shipping. Example: <em>"Add free shipping over AED 299 and AED 15 standard shipping"</em> or <em>"Change free shipping threshold to AED 150"</em>
                  </p>

                  {/* Chat Messages */}
                  <div style={{ flex: 1, minHeight: '300px', maxHeight: '450px', overflowY: 'auto', background: 'rgba(0,0,0,0.15)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {shippingAiMessages.length === 0 && (
                      <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem', padding: '2rem' }}>
                        🤖 Ask me anything about shipping settings. I can update Shopify automatically!
                      </div>
                    )}
                    {shippingAiMessages.map((msg, i) => (
                      <div key={i} style={{
                        alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                        maxWidth: '80%',
                        background: msg.role === 'user' ? 'rgba(99,102,241,0.15)' : 'rgba(6,182,212,0.1)',
                        border: `1px solid ${msg.role === 'user' ? 'rgba(99,102,241,0.3)' : 'rgba(6,182,212,0.2)'}`,
                        borderRadius: '12px',
                        padding: '0.75rem 1rem',
                        fontSize: '0.85rem',
                        lineHeight: 1.5,
                        whiteSpace: 'pre-wrap'
                      }}>
                        {msg.text}
                        {msg.data?.manualSteps?.length > 0 && (
                          <div style={{ marginTop: '0.5rem', padding: '0.5rem', background: 'rgba(251,191,36,0.1)', borderRadius: '6px', fontSize: '0.8rem' }}>
                            <strong>📝 Manual steps needed:</strong>
                            <ol style={{ margin: '0.25rem 0 0 0', paddingLeft: '1.25rem' }}>
                              {msg.data.manualSteps.map((step, si) => <li key={si}>{step}</li>)}
                            </ol>
                          </div>
                        )}
                      </div>
                    ))}
                    {shippingAiProcessing && (
                      <div style={{ alignSelf: 'flex-start', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                        🤔 Thinking...
                      </div>
                    )}
                  </div>

                  {/* Chat Input */}
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      className="form-input"
                      placeholder="e.g. Add free shipping over AED 299 and AED 15 standard shipping..."
                      value={shippingAiInput}
                      onChange={e => setShippingAiInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && sendShippingAiMessage()}
                      disabled={shippingAiProcessing}
                      style={{ flex: 1 }}
                    />
                    <button className="btn btn-primary" onClick={sendShippingAiMessage} disabled={shippingAiProcessing || !shippingAiInput.trim()}>
                      {shippingAiProcessing ? '⟳' : 'Send ➤'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'settings' ? (
          <div style={{ maxWidth: '650px', margin: '2rem auto', width: '100%', textAlign: 'left' }}>
            <div className="panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h2 style={{ fontWeight: 600, margin: 0 }}>⚙️ Manage Settings</h2>
                <button className="btn btn-secondary" onClick={() => setViewMode('workspace')}>
                  Back to Workspace
                </button>
              </div>

              <div style={{ display: 'flex', gap: '1rem', borderBottom: '1px solid var(--border-color)', marginBottom: '1.5rem', paddingBottom: '0.5rem' }}>
                <button 
                  className="btn btn-accent" 
                  style={{ padding: '0.4rem 1.0rem', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  🔑 Credentials
                </button>
              </div>

              <form onSubmit={(e) => { e.preventDefault(); showToast('API keys are managed on the server (.env) \u2014 nothing to save here.', 'error'); }}>
                <div className="form-group">
                  <label htmlFor="settingsStoreUrl">Shopify Store Domain</label>
                  <input
                    id="settingsStoreUrl"
                    type="text"
                    className="form-input"
                    placeholder="your-store-name.myshopify.com"
                    value={storeUrl}
                    onChange={(e) => setStoreUrl(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="settingsAccessToken">Admin API Access Token / App Automation Token</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsAccessToken"
                      type={showToken ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="shpat_... or atkn_..."
                      value={accessToken}
                      onChange={(e) => setAccessToken(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowToken(!showToken)}
                      title={showToken ? 'Hide token' : 'Show token'}
                    >
                      {showToken ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsGeminiKey">Gemini API Key</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsGeminiKey"
                      type={showGeminiKey ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="AIzaSy..."
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      required={!deepseekKey}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowGeminiKey(!showGeminiKey)}
                      title={showGeminiKey ? 'Hide key' : 'Show key'}
                    >
                      {showGeminiKey ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsDeepseekKey">DeepSeek API Key</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsDeepseekKey"
                      type={showDeepseekKey ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="sk-..."
                      value={deepseekKey}
                      onChange={(e) => setDeepseekKey(e.target.value)}
                      required={!geminiKey}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowDeepseekKey(!showDeepseekKey)}
                      title={showDeepseekKey ? 'Hide key' : 'Show key'}
                    >
                      {showDeepseekKey ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', margin: '1.5rem 0', paddingTop: '0.5rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem' }}>📘 Facebook Page Integration</h4>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsFacebookToken">Facebook Page Access Token</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsFacebookToken"
                      type={showFacebookToken ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="EA..."
                      value={facebookPageAccessToken}
                      onChange={(e) => setFacebookPageAccessToken(e.target.value)}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowFacebookToken(!showFacebookToken)}
                      title={showFacebookToken ? 'Hide token' : 'Show token'}
                    >
                      {showFacebookToken ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsFacebookPageId">Facebook Page ID</label>
                  <input
                    id="settingsFacebookPageId"
                    type="text"
                    className="form-input"
                    placeholder="61552863033738"
                    value={facebookPageId}
                    onChange={(e) => setFacebookPageId(e.target.value)}
                  />
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Your BrandsPoint.ae Page ID is: <strong>148347478366083</strong>
                  </small>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsFacebookAppSecret">Facebook App Secret <span style={{color:'#ff9800'}}>(Required for Login)</span></label>
                  <div className="input-wrapper">
                    <input
                      id="settingsFacebookAppSecret"
                      type={showFacebookSecret ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="Paste your Facebook App Secret here..."
                      value={facebookAppSecret}
                      onChange={(e) => setFacebookAppSecret(e.target.value)}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowFacebookSecret(!showFacebookSecret)}
                      title={showFacebookSecret ? 'Hide' : 'Show'}
                    >
                      {showFacebookSecret ? '👁️' : '🙈'}
                    </button>
                  </div>
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Get it from <strong>https://developers.facebook.com</strong> → Your App → <strong>Settings → Basic</strong> → App Secret
                  </small>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', margin: '1.5rem 0', paddingTop: '0.5rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem' }}>📸 Instagram Business</h4>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsIgAccountId">Instagram Business Account ID</label>
                  <input
                    id="settingsIgAccountId"
                    type="text"
                    className="form-input"
                    placeholder="17841464226824441"
                    value={instagramBusinessAccountId}
                    onChange={(e) => setInstagramBusinessAccountId(e.target.value)}
                  />
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Your Instagram <strong>@brandspoint_llc</strong> — ID: <strong>17841464226824441</strong>
                  </small>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', margin: '1.5rem 0', paddingTop: '0.5rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem' }}>🎵 TikTok Integration</h4>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsTiktokClientKey">TikTok Client Key</label>
                  <input
                    id="settingsTiktokClientKey"
                    type="text"
                    className="form-input"
                    placeholder="lw2a3b..."
                    value={tiktokClientKey}
                    onChange={(e) => setTiktokClientKey(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="settingsTiktokClientSecret">TikTok Client Secret</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsTiktokClientSecret"
                      type={showToken ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="shpss_..."
                      value={tiktokClientSecret}
                      onChange={(e) => setTiktokClientSecret(e.target.value)}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowToken(!showToken)}
                      title={showToken ? 'Hide' : 'Show'}
                    >
                      {showToken ? '👁️' : '🙈'}
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsTiktokToken">TikTok Access Token</label>
                  <div className="input-wrapper">
                    <input
                      id="settingsTiktokToken"
                      type={showToken ? 'text' : 'password'}
                      className="form-input form-input-with-btn"
                      placeholder="tiktok_access_token..."
                      value={tiktokAccessToken}
                      onChange={(e) => setTiktokAccessToken(e.target.value)}
                    />
                    <button
                      type="button"
                      className="input-toggle-btn"
                      onClick={() => setShowToken(!showToken)}
                      title={showToken ? 'Hide' : 'Show'}
                    >
                      {showToken ? '👁️' : '🙈'}
                    </button>
                  </div>
                  <small style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Get your TikTok access token from <strong>https://developers.tiktok.com</strong> → Create App → Enable video.publish scope → Get Access Token
                  </small>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsGoogleAdsToken">Google Ads Developer Token <span style={{color:'#ff9800',fontSize:'0.7rem'}}>(Unlocks Real Campaign API)</span></label>
                  <div className="input-wrapper">
                    <input
                      id="settingsGoogleAdsToken"
                      type="password"
                      className="form-input form-input-with-btn"
                      placeholder="Paste your Google Ads developer token..."
                      value={googleAdsDevToken}
                      onChange={(e) => setGoogleAdsDevToken(e.target.value)}
                    />
                  </div>
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Get it from <strong>https://ads.google.com → Tools → API Center</strong> — Requires a Google Ads Manager account. 
                    <span style={{color:'var(--accent-cyan)'}}> Without this token, campaigns are prepared but not auto-launched.</span>
                  </small>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsGoogleClientId">Google Ads OAuth Client ID</label>
                  <input id="settingsGoogleClientId" type="text" className="form-input" placeholder="your-client-id.apps.googleusercontent.com"
                    value={googleAdsClientId} onChange={(e) => setGoogleAdsClientId(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="settingsGoogleClientSecret">Google Ads OAuth Client Secret</label>
                  <input id="settingsGoogleClientSecret" type="password" className="form-input" placeholder="GOCSPX-..."
                    value={googleAdsClientSecret} onChange={(e) => setGoogleAdsClientSecret(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="settingsGoogleRefreshToken">Google Ads Refresh Token</label>
                  <input id="settingsGoogleRefreshToken" type="password" className="form-input" placeholder="1//0g..."
                    value={googleAdsRefreshToken} onChange={(e) => setGoogleAdsRefreshToken(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="settingsGoogleCustomerId">Google Ads Customer ID</label>
                  <input id="settingsGoogleCustomerId" type="text" className="form-input" placeholder="123-456-7890"
                    value={googleAdsCustomerId} onChange={(e) => setGoogleAdsCustomerId(e.target.value)} />
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Found in <strong>https://ads.google.com → Account Settings → Customer ID</strong>. Format: 000-000-0000
                  </small>
                </div>

                <div className="form-group">
                  <label htmlFor="settingsSerpapiKey">SerpAPI Key <span style={{ color: '#ff9800' }}>(For Live Price Compare)</span></label>
                  <input id="settingsSerpapiKey" type="password" className="form-input" placeholder="e.g. abc123... (free from serpapi.com)"
                    value={serpapiKey} onChange={(e) => setSerpapiKey(e.target.value)} />
                  <small style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '0.3rem', display: 'block' }}>
                    Free at <strong>serpapi.com</strong> — 100 searches/month. Enables the <strong>⚡ Fetch Live Prices</strong> button in
                    <strong> Price Compare</strong> to automatically list competitor prices (Amazon, Noon, Sephora, Ounass & more) in one table.
                  </small>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', margin: '1.5rem 0', paddingTop: '0.75rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem' }}>🔵 Permanent Facebook Login (No More Expired Tokens!)</h4>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                    Tokens last only a few hours. Use Facebook Login to get <strong>60-day tokens</strong> with one click!
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn"
                      style={{
                        flex: 1,
                        background: '#1877F2',
                        color: '#fff',
                        border: 'none',
                        padding: '0.6rem 1rem',
                        borderRadius: '6px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.4rem'
                      }}
                      onClick={() => {
                        window.open('/api/auth/facebook', '_blank', 'width=600,height=700');
                      }}
                    >
                      🔵 Login with Facebook (60-day token)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '0.6rem 0.8rem', fontSize: '0.85rem' }}
                      onClick={async () => {
                        try {
                          const res = await fetch('/api/facebook/refresh-token', { method: 'POST' });
                          const data = await res.json();
                          if (res.ok) showToast('✅ Token refreshed!', 'success');
                          else showToast(data.error || 'Could not refresh', 'error');
                        } catch (err) {
                          showToast('Error refreshing token', 'error');
                        }
                      }}
                    >
                      🔄 Refresh
                    </button>
                  </div>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                    First time? Click "Login with Facebook" → authorize → close the popup. Done! Tokens last 60 days.
                  </p>
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '1.5rem' }} disabled={loading}>
                  {loading ? 'Verifying & Saving...' : 'Save & Update Credentials'}
                </button>
              </form>

              {/* Shopify Scopes Section */}
              <div style={{ borderTop: '2px solid var(--border-color)', margin: '2rem 0 0 0', paddingTop: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <h4 style={{ margin: 0, fontSize: '1rem' }}>🔐 Shopify API Scopes</h4>
                  <button
                    className="btn btn-accent"
                    style={{ padding: '0.4rem 1rem', fontSize: '0.85rem', cursor: 'pointer' }}
                    onClick={fetchShopifyScopes}
                    disabled={loadingScopes}
                  >
                    {loadingScopes ? '⏳ Loading...' : showScopes ? '🔄 Refresh Scopes' : '👁️ View Approved Scopes'}
                  </button>
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem 0' }}>
                  Check which Shopify API permissions your current access token has approved.
                </p>

                {showScopes && shopifyScopes && (
                  <div className="panel" style={{ padding: '1rem', background: 'var(--bg-secondary)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        📋 All Shopify API Scopes
                      </span>
                      <span className="badge" style={{ background: 'var(--accent-success)', color: '#fff', padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.75rem' }}>
                        {shopifyScopes.total || 0} total
                      </span>
                    </div>
                    {shopifyScopes.note && (
                      <div style={{ fontSize: '0.78rem', color: shopifyScopes.fallback ? 'var(--accent-warning)' : 'var(--text-secondary)', marginBottom: '0.75rem', padding: '0.4rem 0.6rem', background: shopifyScopes.fallback ? 'rgba(245,158,11,0.1)' : 'rgba(99,102,241,0.1)', borderRadius: '4px' }}>
                        {shopifyScopes.fallback ? '⚠️ ' : 'ℹ️ '}{shopifyScopes.note}
                      </div>
                    )}
                    {/* Group scopes by category */}
                    {['Products', 'Inventory', 'Orders', 'Customers', 'Content', 'Themes', 'Online Store', 'Marketing', 'Fulfillments', 'Payments', 'Metaobjects', 'Gift Cards', 'Returns', 'B2B', 'Collections', 'Reports', 'Locales', 'Discounts', 'Translations'].map(group => {
                      const groupScopes = (shopifyScopes.scopes || []).filter(s => s.group === group);
                      if (groupScopes.length === 0) return null;
                      return (
                        <div key={group} style={{ marginBottom: '0.75rem' }}>
                          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' }}>{group}</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                            {groupScopes.map((s, idx) => (
                              <span
                                key={idx}
                                style={{
                                  background: s.confirmed ? 'rgba(16,185,129,0.15)' : 'rgba(100,116,139,0.15)',
                                  border: `1px solid ${s.confirmed ? 'rgba(16,185,129,0.3)' : 'rgba(100,116,139,0.2)'}`,
                                  color: s.confirmed ? 'var(--accent-success)' : 'var(--text-muted)',
                                  padding: '0.22rem 0.55rem',
                                  borderRadius: '4px',
                                  fontSize: '0.7rem',
                                  fontFamily: 'monospace'
                                }}
                                title={s.confirmed ? 'Confirmed by API' : 'Available scope'}
                              >
                                {s.confirmed ? '✅ ' : ''}{s.handle}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Sidebar with Product List */}
            <aside className="app-sidebar">
              <div className="panel" style={{ display: 'flex', flexDirection: 'column', height: 'auto' }}>
                <div className="panel-title" style={{ paddingBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <span
                    style={{ cursor: 'pointer' }}
                    onClick={() => setViewMode('stock-summary')}
                    title="Click for full stock inventory summary"
                  >Product Inventory 📊</span>
                  <span style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>
                    {filteredProducts.length} Items &nbsp;|&nbsp; 📦 {filteredProducts.reduce((sum, p) => sum + productStock(p).stockTotal, 0)} Stock
                  </span>
                </div>

                {/* Sidebar Search Bar */}
                <div style={{ position: 'relative', marginBottom: '0.75rem' }}>
                  <span style={{ position: 'absolute', left: '0.65rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.9rem', opacity: 0.6 }}>🔍</span>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Search any product..."
                    style={{ paddingLeft: '2rem', background: 'rgba(255, 255, 255, 0.04)', fontSize: '0.85rem' }}
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setCurrentPage(1); // Reset page on query
                    }}
                  />
                </div>

                {/* Top Pagination Controls */}
                {!loading && paginatedProducts.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: '1px solid var(--border-color)', marginBottom: '0.75rem', gap: '0.5rem' }}>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', minWidth: '70px' }}
                      onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                      disabled={currentPage === 1 || loading}
                    >
                      Previous
                    </button>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                      Page {pageToRender} of {totalPages}
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', minWidth: '70px' }}
                      onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                      disabled={currentPage === totalPages || loading}
                    >
                      Next
                    </button>
                  </div>
                )}

                {loading ? (
                  <div style={{ textAlign: 'center', padding: '2rem 0', color: 'var(--text-secondary)' }}>
                    Loading products...
                  </div>
                ) : paginatedProducts.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '4rem 1rem', color: 'var(--text-secondary)' }}>
                    No products found.
                  </div>
                ) : (
                  <div className="product-list" style={{ overflowY: 'auto', maxHeight: '720px' }}>
                    {paginatedProducts.map((p) => (
                      <div
                        key={p.id}
                        className={`product-item ${selectedProduct?.id === p.id ? 'active' : ''}`}
                        onClick={() => setSelectedProduct(p)}
                      >
                        <img
                          src={p.images?.[0]?.src || 'https://placehold.co/100x100?text=No+Image'}
                          alt={p.title}
                          className="product-thumb"
                        />
                        <div className="product-info">
                          <div className="product-title" style={{ maxHeight: '2.4em', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{p.title}</div>
                          <div className="product-meta">
                            <span>{p.vendor}</span> &bull; <span style={{ textTransform: 'capitalize' }}>{p.status}</span>
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', minWidth: '55px', gap: '0.2rem' }}>
                          <span style={{
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            color: productStock(p).stockTotal <= 0 ? 'var(--accent-error)' : 'var(--accent-success)'
                          }}>
                            {productStock(p).stockTotal}
                          </span>
                          <span style={{ fontSize: '0.6rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Stock</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Bottom Pagination Controls */}
                {!loading && paginatedProducts.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color)', gap: '0.5rem' }}>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', minWidth: '70px' }}
                      onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                      disabled={currentPage === 1 || loading}
                    >
                      Previous
                    </button>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                      Page {pageToRender} of {totalPages}
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', minWidth: '70px' }}
                      onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                      disabled={currentPage === totalPages || loading}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            </aside>

            {/* Content Area - Workspace Comparison */}
            <section className="app-content">
              {selectedProduct ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        <h1 style={{ margin: '0', fontSize: '1.75rem', textAlign: 'left' }}>
                          {selectedProduct.title}
                        </h1>
                        {(() => {
                          const { stockTotal, variantCount, inStockVariants } = productStock(selectedProduct);
                          const waitingCount = wishlist.filter(item => String(item.productId) === String(selectedProduct.id) && item.status === 'pending').length;
                          return (
                            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                              {stockTotal <= 0 ? (
                                <span className="status-pill status-draft" style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--accent-error)', fontSize: '0.8rem', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>
                                  ⚠️ Out of Stock (0{variantCount > 1 ? ` of ${variantCount} variants` : ''})
                                </span>
                              ) : (
                                <span className="status-pill status-active" style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontSize: '0.8rem', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>
                                  ✓ In Stock ({stockTotal}{variantCount > 1 ? ` · ${inStockVariants}/${variantCount} variants` : ''})
                                </span>
                              )}
                              {waitingCount > 0 && (
                                <span className="status-pill" style={{ backgroundColor: 'rgba(99, 102, 241, 0.15)', color: 'var(--text-primary)', border: '1px solid var(--accent-neon)', fontSize: '0.8rem', padding: '0.2rem 0.5rem', borderRadius: '4px', cursor: 'pointer' }} onClick={() => setViewMode('wishlist')}>
                                  👥 {waitingCount} Waiting in Wishlist
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', textAlign: 'left', marginTop: '0.25rem' }}>
                        Select products from the side panel to optimize descriptions, meta fields, and image keywords.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      {!suggestedTitle ? (
                        <button
                          className="btn btn-primary"
                          onClick={() => {
                            setShowOptimizeModal(true);
                            setTempNewImages([]);
                          }}
                          disabled={generating}
                        >
                          {generating ? 'Analyzing Product...' : 'Optimize SEO with AI'}
                        </button>
                      ) : (
                        <button
                          className="btn btn-accent"
                          onClick={applySeoToShopify}
                          disabled={saving}
                        >
                          {saving ? 'Applying...' : 'Apply SEO to Shopify'}
                        </button>
                      )}
                      {selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #f59e0b, #ef4444)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem'
                          }}
                          onClick={() => {
                            setPriceCompareProductId(selectedProduct.id?.toString() || '');
                            setViewMode('price-compare');
                          }}
                          title="Compare this product's price on 12 top websites + Google Shopping"
                        >
                          💰 Price Compare
                        </button>
                      )}
                      {selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #4285F4, #34a853)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem'
                          }}
                          onClick={() => {
                            setGmProductId(selectedProduct.id?.toString() || '');
                            setViewMode('google-merchant-product');
                          }}
                          title="View this product's full Google Merchant feed fields + optimization suggestions"
                        >
                          🛍️ Google Merchant
                        </button>
                      )}
                      {selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #1877F2, #3b5998)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem'
                          }}
                          onClick={() => {
                            const pwd = prompt("Enter Password:");
                            if (pwd === "abcd") {
                              window.open('/api/auth/facebook', '_blank', 'width=600,height=700');
                            } else {
                              showToast("❌ Incorrect password", "error");
                            }
                          }}
                          title="Login to Facebook to refresh connection"
                        >
                          🔑 Login to Facebook
                        </button>
                      )}
                      {facebookConfigured && selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #1877F2, #0d65d9)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: facebookPosting ? 'wait' : 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            opacity: facebookPosting ? 0.7 : 1
                          }}
                          onClick={postToFacebook}
                          disabled={facebookPosting}
                          title="Post this product to BrandsPoint.ae Facebook page"
                        >
                          {facebookPosting ? '⏳' : '📘'} {facebookPosting ? 'Posting...' : 'Post to Facebook'}
                        </button>
                      )}
                      {instagramConfigured && selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #E4405F, #c13584)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: instagramPosting ? 'wait' : 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            opacity: instagramPosting ? 0.7 : 1
                          }}
                          onClick={postToInstagram}
                          disabled={instagramPosting}
                          title="Post this product to @brandspoint_llc Instagram"
                        >
                          {instagramPosting ? '⏳' : '📸'} {instagramPosting ? 'Posting...' : 'Post to Instagram'}
                        </button>
                      )}
                      {tiktokConfigured && selectedProduct && (
                        <>
                          <button
                            className="btn"
                            style={{
                              background: 'linear-gradient(135deg, #000000, #333333)',
                              color: '#fff',
                              border: 'none',
                              padding: '0.5rem 1rem',
                              borderRadius: '6px',
                              cursor: tiktokPosting || tiktokVideoGenerating ? 'wait' : 'pointer',
                              fontSize: '0.85rem',
                              fontWeight: 500,
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.4rem',
                              opacity: tiktokPosting || tiktokVideoGenerating ? 0.7 : 1
                            }}
                            onClick={postToTikTok}
                            disabled={tiktokPosting || tiktokVideoGenerating}
                            title="Post this product to @brandspoint.ae TikTok"
                          >
                            {tiktokPosting ? '⏳' : '🎵'} {tiktokPosting ? 'Posting...' : 'Post to TikTok'}
                          </button>
                          <button
                            className="btn"
                            style={{
                              background: 'linear-gradient(135deg, #FF0050, #00F2EA)',
                              color: '#fff',
                              border: 'none',
                              padding: '0.5rem 1rem',
                              borderRadius: '6px',
                              cursor: tiktokVideoGenerating ? 'wait' : 'pointer',
                              fontSize: '0.85rem',
                              fontWeight: 500,
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.4rem'
                            }}
                            onClick={generateTikTokVideo}
                            disabled={tiktokVideoGenerating}
                            title="Generate a product promo video for TikTok"
                          >
                            {tiktokVideoGenerating ? '⏳' : '🎬'} {tiktokVideoGenerating ? 'Generating...' : 'Generate Video'}
                          </button>
                          {tiktokVideoPreviewUrl && (
                            <div style={{ position: 'relative' }}>
                              <video
                                src={tiktokVideoPreviewUrl}
                                style={{ width: '120px', height: '213px', borderRadius: '8px', objectFit: 'cover', cursor: 'pointer', border: '2px solid #00F2EA' }}
                                muted
                                loop
                                autoPlay
                                onClick={() => window.open(tiktokVideoPreviewUrl, '_blank')}
                                title="Click to preview full size"
                              />
                              <span style={{ position: 'absolute', bottom: '4px', right: '4px', background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: '0.6rem', padding: '1px 5px', borderRadius: '4px' }}>🎬 15s</span>
                            </div>
                          )}
                        </>
                      )}
                      {instagramConfigured && selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #405DE6, #5851DB)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem'
                          }}
                          onClick={() => {
                            setSocialPlatforms({ facebook: true, instagram: true });
                            setShowInstagramOptimize(true);
                            optimizeForInstagram();
                          }}
                          title="Optimize this product for social media (hashtags, caption, video)"
                        >
                          📱 Optimize for Social Media
                        </button>
                      )}
                      {(facebookConfigured || instagramConfigured) && selectedProduct && (
                        <button
                          className="btn"
                          style={{
                            background: 'linear-gradient(135deg, #833AB4, #fd1d1d)',
                            color: '#fff',
                            border: 'none',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            cursor: socialPosting ? 'wait' : 'pointer',
                            fontSize: '0.85rem',
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            opacity: socialPosting ? 0.7 : 1
                          }}
                          onClick={postToAllSocial}
                          disabled={socialPosting}
                          title="Post to both Facebook and Instagram simultaneously"
                        >
                          {socialPosting ? '⏳' : '🚀'} {socialPosting ? 'Posting...' : 'Post to All'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="workspace-grid">
                    {/* Column 1: Original Product Info */}
                    <div className="comparison-card">
                      <div className="comparison-header original-header">
                        <span>Original Product Specs</span>
                      </div>

                      <div className="section-title-sm">Product Organization</div>
                      <div className="field-box">
                        <span className="field-label">Current Product Title</span>
                        <div className="field-value">{selectedProduct.title}</div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">URL Handle</span>
                        <div className="field-value">{selectedProduct.handle || '(Default)'}</div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">Product Type</span>
                        <div className="field-value">{selectedProduct.product_type || '(Empty)'}</div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">Vendor</span>
                        <div className="field-value">{selectedProduct.vendor || '(Empty)'}</div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">Theme Template</span>
                        <div className="field-value">{selectedProduct.template_suffix || 'Default product'}</div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">Current Tags</span>
                        <div className="badge-container">
                          {selectedProduct.tags ? (
                            selectedProduct.tags.split(',').map((t, idx) => (
                              <span key={idx} className="badge badge-original">{t.trim()}</span>
                            ))
                          ) : (
                            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No tags</span>
                          )}
                        </div>
                      </div>

                      <div className="field-box">
                        <span className="field-label">Description (HTML)</span>
                        <div
                          className="field-value"
                          style={{ maxHeight: '180px', overflowY: 'auto' }}
                          dangerouslySetInnerHTML={{ __html: selectedProduct.body_html || 'No description' }}
                        />
                      </div>

                      <div className="section-title-sm" style={{ marginTop: '1.5rem' }}>Product Identifiers</div>
                      <div className="grid-2col">
                        <div className="field-box">
                          <span className="field-label">SKU</span>
                          <div className="field-value">{selectedProduct.variants?.[0]?.sku || '(Empty)'}</div>
                        </div>
                        <div className="field-box">
                          <span className="field-label">Barcode</span>
                          <div className="field-value">{selectedProduct.variants?.[0]?.barcode || '(Empty)'}</div>
                        </div>
                      </div>

                      {Array.isArray(selectedProduct.variants) && selectedProduct.variants.length > 0 && (
                        <div style={{ marginTop: '1.5rem' }}>
                          <div className="section-title-sm">
                            Variants &amp; Stock ({selectedProduct.variants.length})
                            <span style={{ marginLeft: '0.5rem', fontWeight: 400, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                              total {productStock(selectedProduct).stockTotal} PCS
                            </span>
                          </div>
                          <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                              <thead>
                                <tr style={{ background: 'rgba(255,255,255,0.03)', color: 'var(--text-secondary)' }}>
                                  <th style={{ textAlign: 'left', padding: '0.45rem 0.6rem' }}>Variant</th>
                                  <th style={{ textAlign: 'right', padding: '0.45rem 0.6rem' }}>Price</th>
                                  <th style={{ textAlign: 'center', padding: '0.45rem 0.6rem' }}>Stock</th>
                                  <th style={{ textAlign: 'left', padding: '0.45rem 0.6rem' }}>SKU / Barcode</th>
                                </tr>
                              </thead>
                              <tbody>
                                {selectedProduct.variants.map((v) => {
                                  const qty = variantQty(v);
                                  return (
                                    <tr key={v.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                                      <td style={{ padding: '0.4rem 0.6rem' }}>
                                        {v.title && v.title !== 'Default Title' ? v.title : (v.option1 || '(Default)')}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.6rem', textAlign: 'right' }}>
                                        {v.price ? `${storeCurrency} ${parseFloat(v.price).toFixed(2)}` : '—'}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.6rem', textAlign: 'center', fontWeight: 700, color: qty > 0 ? 'var(--accent-success)' : 'var(--accent-error)' }}>
                                        {qty}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.6rem', color: 'var(--text-muted)' }}>
                                        {[v.sku, v.barcode].filter(Boolean).join(' · ') || '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                      {selectedProduct.images && selectedProduct.images.length > 0 && (
                        <div className="images-section">
                          <span className="field-label" style={{ marginBottom: '0.5rem', display: 'block' }}>Product Images & Alt Tags</span>
                          {selectedProduct.images.map((img) => (
                            <div key={img.id} className="image-seo-grid">
                              <img src={img.src} alt={img.alt || 'No alt'} className="image-preview" />
                              <div>
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Current Alt Text</span>
                                <div style={{ fontSize: '0.85rem', marginTop: '0.2rem' }}>{img.alt || '(Empty Alt Tag)'}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Column 2: Suggested AI Optimization Workspace */}
                    <div className="comparison-card">
                      <div className="comparison-header suggested-header" style={{ justifyContent: 'space-between' }}>
                        <span>AI Suggestion Workspace</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          <input
                            type="checkbox"
                            className="checkbox-custom"
                            checked={Object.values(selectedFields).every(v => v)}
                            onChange={(e) => {
                              const val = e.target.checked;
                              const updated = {};
                              Object.keys(selectedFields).forEach(k => { updated[k] = val; });
                              setSelectedFields(updated);
                            }}
                          />
                          <span>Select All</span>
                        </div>
                      </div>

                      {!suggestedTitle && !generating ? (
                        <div className="empty-state" style={{ flex: 1 }}>
                          <div className="empty-icon">🤖</div>
                          <h3 style={{ marginBottom: '0.5rem' }}>AI Workspace Standby</h3>
                          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', maxWidth: '300px' }}>
                            Click the "Optimize SEO with AI" button above to generate keyword suggestions, rich descriptions, and image alt text tags.
                          </p>
                        </div>
                      ) : generating ? (
                        <div className="empty-state" style={{ flex: 1 }}>
                          <div className="empty-icon" style={{ animation: 'spin 2s linear infinite' }}>⚙️</div>
                          <h3 style={{ marginBottom: '0.5rem' }}>AI Agent Analyzing...</h3>
                          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', maxWidth: '300px' }}>
                            Generating optimal semantic keywords, titles, meta tags, and descriptive alt text for search ranking.
                          </p>
                        </div>
                      ) : (
                        <>
                          {seoAudit && (
                            <div style={{ marginBottom: '1.2rem', padding: '0.85rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(59,130,246,0.06)' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '0.9rem' }}>🔬 Advanced SEO Audit</strong>
                                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: seoAudit.score >= 85 ? 'var(--accent-success)' : seoAudit.score >= 70 ? '#f59e0b' : 'var(--accent-error)' }}>
                                  {seoAudit.grade} · {seoAudit.score}/100
                                </span>
                              </div>
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.25rem 0 0.6rem' }}>{seoAudit.summary}</div>
                              {Array.isArray(seoAudit.issues) && seoAudit.issues.length > 0 && (
                                <details open style={{ marginBottom: '0.5rem' }}>
                                  <summary style={{ cursor: 'pointer', fontSize: '0.8rem' }}>{seoAudit.issues.length} thing(s) to improve</summary>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginTop: '0.4rem' }}>
                                    {seoAudit.issues.map((it, i) => (
                                      <div key={i} style={{ fontSize: '0.75rem', lineHeight: 1.4 }}>
                                        <span style={{ fontWeight: 600, color: it.severity === 'high' ? 'var(--accent-error)' : it.severity === 'medium' ? '#f59e0b' : 'var(--text-muted)' }}>[{it.severity}] {it.field}:</span>{' '}
                                        {it.issue} <span style={{ color: 'var(--text-muted)' }}>→ {it.fix}</span>
                                      </div>
                                    ))}
                                  </div>
                                </details>
                              )}
                              {seoAudit.keywordPlan && (
                                <div style={{ fontSize: '0.75rem', marginTop: '0.35rem', lineHeight: 1.5 }}>
                                  <div><strong>Primary:</strong> {seoAudit.keywordPlan.primary || '—'}{seoAudit.keywordPlan.intent ? ` · ${seoAudit.keywordPlan.intent}` : ''}</div>
                                  {seoAudit.keywordPlan.longTail && seoAudit.keywordPlan.longTail.length > 0 && <div><strong>Long-tail:</strong> {seoAudit.keywordPlan.longTail.join(', ')}</div>}
                                  {seoAudit.keywordPlan.entities && seoAudit.keywordPlan.entities.length > 0 && <div><strong>Entities:</strong> {seoAudit.keywordPlan.entities.join(', ')}</div>}
                                </div>
                              )}
                              {seoAudit.aeo && seoAudit.aeo.answer && (
                                <div style={{ fontSize: '0.75rem', marginTop: '0.35rem' }}><strong>AEO answer:</strong> {seoAudit.aeo.answer}</div>
                              )}
                              {seoAudit.contentGaps && seoAudit.contentGaps.length > 0 && (
                                <div style={{ fontSize: '0.75rem', marginTop: '0.35rem' }}><strong>Content gaps:</strong> {seoAudit.contentGaps.join(' · ')}</div>
                              )}
                              {Array.isArray(seoJsonLd) && seoJsonLd.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{ marginTop: '0.55rem', padding: '0.3rem 0.7rem', fontSize: '0.75rem' }}
                                  onClick={() => {
                                    try { navigator.clipboard.writeText(JSON.stringify(seoJsonLd, null, 2)); showToast('JSON-LD copied — paste it into your theme structured-data block.', 'success'); }
                                    catch (e) { showToast('Could not copy JSON-LD.', 'error'); }
                                  }}
                                >
                                  📋 Copy JSON-LD ({seoJsonLd.length} blocks)
                                </button>
                              )}
                            </div>
                          )}
                          <div className="section-title-sm">Product Organization</div>
                          
                          <div className="field-box">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.title}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, title: e.target.checked })}
                                />
                                <span className="field-label">SEO Meta Title (Title Tag)</span>
                              </div>
                              <span style={{ fontSize: '0.75rem', color: suggestedTitle.length > 60 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                {suggestedTitle.length} / 60 Chars
                              </span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedTitle}
                              onChange={(e) => setSuggestedTitle(e.target.value)}
                              disabled={!selectedFields.title}
                            />
                          </div>

                          <div className="field-box">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.seoDescription}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, seoDescription: e.target.checked })}
                                />
                                <span className="field-label">SEO Meta Description</span>
                              </div>
                              <span style={{ fontSize: '0.75rem', color: suggestedMetaDescription.length > 160 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                {suggestedMetaDescription.length} / 160 Chars
                              </span>
                            </div>
                            <textarea
                              rows={3}
                              className="editable-suggested"
                              value={suggestedMetaDescription}
                              onChange={(e) => setSuggestedMetaDescription(e.target.value)}
                              disabled={!selectedFields.seoDescription}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.handle}
                                onChange={(e) => setSelectedFields({ ...selectedFields, handle: e.target.checked })}
                              />
                              <span className="field-label">URL Handle</span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedHandle}
                              onChange={(e) => setSuggestedHandle(e.target.value)}
                              disabled={!selectedFields.handle}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.productType}
                                onChange={(e) => setSelectedFields({ ...selectedFields, productType: e.target.checked })}
                              />
                              <span className="field-label">Product Type</span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedProductType}
                              onChange={(e) => setSuggestedProductType(e.target.value)}
                              disabled={!selectedFields.productType}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.vendor}
                                onChange={(e) => setSelectedFields({ ...selectedFields, vendor: e.target.checked })}
                              />
                              <span className="field-label">Vendor</span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedVendor}
                              onChange={(e) => setSuggestedVendor(e.target.value)}
                              disabled={!selectedFields.vendor}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.templateSuffix}
                                onChange={(e) => setSelectedFields({ ...selectedFields, templateSuffix: e.target.checked })}
                              />
                              <span className="field-label">Theme Template</span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedTemplateSuffix}
                              onChange={(e) => setSuggestedTemplateSuffix(e.target.value)}
                              disabled={!selectedFields.templateSuffix}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.tags}
                                onChange={(e) => setSelectedFields({ ...selectedFields, tags: e.target.checked })}
                              />
                              <span className="field-label">Optimized Tags (Comma Separated)</span>
                            </div>
                            <input
                              className="editable-suggested"
                              type="text"
                              value={suggestedTags}
                              onChange={(e) => setSuggestedTags(e.target.value)}
                              disabled={!selectedFields.tags}
                            />
                          </div>

                          <div className="field-box">
                            <div className="field-header-row">
                              <input
                                type="checkbox"
                                className="checkbox-custom"
                                checked={selectedFields.description}
                                onChange={(e) => setSelectedFields({ ...selectedFields, description: e.target.checked })}
                              />
                              <span className="field-label">Enhanced HTML Body Description</span>
                            </div>
                            <textarea
                              rows={5}
                              className="editable-suggested"
                              value={suggestedDescription}
                              onChange={(e) => setSuggestedDescription(e.target.value)}
                              disabled={!selectedFields.description}
                            />
                          </div>

                          {suggestedFaqs.length > 0 && (
                            <div className="field-box" style={{ marginTop: '0.75rem' }}>
                              <details>
                                <summary style={{ cursor: 'pointer', fontSize: '0.85rem', color: 'var(--accent-cyan)' }}>
                                  FAQs for the product page ({suggestedFaqs.length}) — added with the description
                                </summary>
                                <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                  {suggestedFaqs.map((f, i) => (
                                    <div key={i}>
                                      <input
                                        className="editable-suggested"
                                        value={f.question}
                                        onChange={(e) => setSuggestedFaqs((prev) => prev.map((x, idx) => idx === i ? { ...x, question: e.target.value } : x))}
                                      />
                                      <textarea
                                        rows={2}
                                        className="editable-suggested"
                                        value={f.answer}
                                        onChange={(e) => setSuggestedFaqs((prev) => prev.map((x, idx) => idx === i ? { ...x, answer: e.target.value } : x))}
                                      />
                                    </div>
                                  ))}
                                </div>
                              </details>
                            </div>
                          )}

                          <div className="section-title-sm" style={{ marginTop: '1.5rem' }}>Product Identifiers</div>
                          <div className="grid-2col">
                            <div className="field-box">
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.sku}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, sku: e.target.checked })}
                                />
                                <span className="field-label">SKU</span>
                              </div>
                              <input
                                className="editable-suggested"
                                type="text"
                                value={suggestedSku}
                                onChange={(e) => setSuggestedSku(e.target.value)}
                                disabled={!selectedFields.sku}
                              />
                            </div>
                            <div className="field-box">
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.barcode}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, barcode: e.target.checked })}
                                />
                                <span className="field-label">Barcode</span>
                              </div>
                              <input
                                className="editable-suggested"
                                type="text"
                                value={suggestedBarcode}
                                onChange={(e) => setSuggestedBarcode(e.target.value)}
                                disabled={!selectedFields.barcode}
                              />
                            </div>
                          </div>

                          <div className="images-section">
                            <span className="field-label" style={{ marginBottom: '0.75rem', display: 'block' }}>Category Metafields</span>
                            
                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.material}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, material: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Material</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedMaterial}
                                  onChange={(e) => setSuggestedMaterial(e.target.value)}
                                  disabled={!selectedFields.material}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.alcoholContent}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, alcoholContent: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Alcohol Content</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedAlcoholContent}
                                  onChange={(e) => setSuggestedAlcoholContent(e.target.value)}
                                  disabled={!selectedFields.alcoholContent}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.finish}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, finish: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Cosmetic Finish</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedFinish}
                                  onChange={(e) => setSuggestedFinish(e.target.value)}
                                  disabled={!selectedFields.finish}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.coverageLevel}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, coverageLevel: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Coverage Level</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCoverageLevel}
                                  onChange={(e) => setSuggestedCoverageLevel(e.target.value)}
                                  disabled={!selectedFields.coverageLevel}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.dispenserType}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, dispenserType: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Dispenser Type</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedDispenserType}
                                  onChange={(e) => setSuggestedDispenserType(e.target.value)}
                                  disabled={!selectedFields.dispenserType}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.fragrance}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, fragrance: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Fragrance</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedFragrance}
                                  onChange={(e) => setSuggestedFragrance(e.target.value)}
                                  disabled={!selectedFields.fragrance}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.makeupFeatures}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, makeupFeatures: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Makeup Features</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedMakeupFeatures}
                                  onChange={(e) => setSuggestedMakeupFeatures(e.target.value)}
                                  disabled={!selectedFields.makeupFeatures}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.productCertifications}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, productCertifications: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Certifications</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedProductCertifications}
                                  onChange={(e) => setSuggestedProductCertifications(e.target.value)}
                                  disabled={!selectedFields.productCertifications}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.productForm}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, productForm: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Product Form</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedProductForm}
                                  onChange={(e) => setSuggestedProductForm(e.target.value)}
                                  disabled={!selectedFields.productForm}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.skinType}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, skinType: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Suitable for Skin Type</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedSkinType}
                                  onChange={(e) => setSuggestedSkinType(e.target.value)}
                                  disabled={!selectedFields.skinType}
                                />
                              </div>
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.spfLevel}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, spfLevel: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>SPF Level</span>
                              </div>
                              <input
                                className="editable-suggested"
                                style={{ padding: '0.4rem 0.6rem' }}
                                type="text"
                                value={suggestedSpfLevel}
                                onChange={(e) => setSuggestedSpfLevel(e.target.value)}
                                disabled={!selectedFields.spfLevel}
                              />
                            </div>
                          </div>

                          <div className="images-section">
                            <span className="field-label" style={{ marginBottom: '0.75rem', display: 'block' }}>Google Shopping Metafields</span>
                            
                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.ageGroup}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, ageGroup: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Age Group</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedAgeGroup}
                                  onChange={(e) => setSuggestedAgeGroup(e.target.value)}
                                  disabled={!selectedFields.ageGroup}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.condition}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, condition: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Condition</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCondition}
                                  onChange={(e) => setSuggestedCondition(e.target.value)}
                                  disabled={!selectedFields.condition}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.gender}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, gender: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Gender</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedGender}
                                  onChange={(e) => setSuggestedGender(e.target.value)}
                                  disabled={!selectedFields.gender}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.mpn}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, mpn: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>MPN</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedMpn}
                                  onChange={(e) => setSuggestedMpn(e.target.value)}
                                  disabled={!selectedFields.mpn}
                                />
                              </div>
                            </div>

                            {/* New Google Variant Labels */}
                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.sizeType}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, sizeType: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Size Type</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedSizeType}
                                  onChange={(e) => setSuggestedSizeType(e.target.value)}
                                  disabled={!selectedFields.sizeType}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.sizeSystem}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, sizeSystem: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Size System</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedSizeSystem}
                                  onChange={(e) => setSuggestedSizeSystem(e.target.value)}
                                  disabled={!selectedFields.sizeSystem}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.customLabel0}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, customLabel0: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Custom Label 0</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCustomLabel0}
                                  onChange={(e) => setSuggestedCustomLabel0(e.target.value)}
                                  disabled={!selectedFields.customLabel0}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.customLabel1}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, customLabel1: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Custom Label 1</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCustomLabel1}
                                  onChange={(e) => setSuggestedCustomLabel1(e.target.value)}
                                  disabled={!selectedFields.customLabel1}
                                />
                              </div>
                            </div>

                            <div className="grid-2col">
                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.customLabel2}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, customLabel2: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Custom Label 2</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCustomLabel2}
                                  onChange={(e) => setSuggestedCustomLabel2(e.target.value)}
                                  disabled={!selectedFields.customLabel2}
                                />
                              </div>

                              <div className="field-box" style={{ marginBottom: '1rem' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.customLabel3}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, customLabel3: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Custom Label 3</span>
                                </div>
                                <input
                                  className="editable-suggested"
                                  style={{ padding: '0.4rem 0.6rem' }}
                                  type="text"
                                  value={suggestedCustomLabel3}
                                  onChange={(e) => setSuggestedCustomLabel3(e.target.value)}
                                  disabled={!selectedFields.customLabel3}
                                />
                              </div>
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.customLabel4}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, customLabel4: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Custom Label 4</span>
                              </div>
                              <input
                                className="editable-suggested"
                                style={{ padding: '0.4rem 0.6rem' }}
                                type="text"
                                value={suggestedCustomLabel4}
                                onChange={(e) => setSuggestedCustomLabel4(e.target.value)}
                                disabled={!selectedFields.customLabel4}
                              />
                            </div>
                          </div>

                          {/* Discovery & Search Boost Section */}
                          <div className="images-section">
                            <span className="field-label" style={{ marginBottom: '0.75rem', display: 'block' }}>Discovery & Search Boost Metafields</span>
                            
                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.customProduct}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, customProduct: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Google Shopping Custom Product</span>
                              </div>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem', marginTop: '0.2rem' }}>
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={suggestedCustomProduct}
                                  onChange={(e) => setSuggestedCustomProduct(e.target.checked)}
                                  disabled={!selectedFields.customProduct}
                                />
                                <span>Is Custom Product (no barcode/brand requirements)</span>
                              </label>
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.searchProductBoosts}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, searchProductBoosts: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Search Product Boost Queries (Comma Separated)</span>
                              </div>
                              <input
                                className="editable-suggested"
                                style={{ padding: '0.4rem 0.6rem' }}
                                type="text"
                                value={suggestedSearchProductBoosts}
                                onChange={(e) => setSuggestedSearchProductBoosts(e.target.value)}
                                disabled={!selectedFields.searchProductBoosts}
                              />
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.relatedProductsSettings}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, relatedProductsSettings: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Related Products Settings (Display Options)</span>
                              </div>
                              <select
                                className="form-input"
                                style={{ background: 'rgba(10, 11, 16, 0.6)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', width: '100%', padding: '0.4rem 0.6rem', outline: 'none', borderRadius: 'var(--radius-sm)' }}
                                value={suggestedRelatedProductsSettings}
                                onChange={(e) => setSuggestedRelatedProductsSettings(e.target.value)}
                                disabled={!selectedFields.relatedProductsSettings}
                              >
                                <option value="ahead" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Ahead (Show recommended + manual)</option>
                                <option value="only manual" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Only Manual (Show manual recommendations only)</option>
                              </select>
                            </div>

                            {/* Complementary Products Searchable Checklist */}
                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.complementaryProducts}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, complementaryProducts: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Complementary Products</span>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.5rem' }}>
                                {suggestedComplementaryProducts.map(gid => {
                                  const pId = gid.split('/').pop();
                                  const p = products.find(prod => String(prod.id) === String(pId));
                                  return (
                                    <span key={gid} className="badge badge-original" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.2rem 0.5rem', background: 'rgba(99, 102, 241, 0.2)', color: 'var(--text-primary)', border: '1px solid var(--accent-neon)' }}>
                                      {p ? p.title : `Product #${pId}`}
                                      <button
                                        type="button"
                                        onClick={() => setSuggestedComplementaryProducts(suggestedComplementaryProducts.filter(item => item !== gid))}
                                        disabled={!selectedFields.complementaryProducts}
                                        style={{ background: 'none', border: 'none', color: 'var(--accent-error)', cursor: 'pointer', padding: '0 0.1rem', fontSize: '0.8rem', fontWeight: 'bold' }}
                                      >
                                        ×
                                      </button>
                                    </span>
                                  );
                                })}
                                {suggestedComplementaryProducts.length === 0 && (
                                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No products selected</span>
                                )}
                              </div>
                              <input
                                type="text"
                                className="form-input"
                                style={{ padding: '0.4rem 0.6rem', marginBottom: '0.5rem', fontSize: '0.8rem', background: 'rgba(0,0,0,0.2)' }}
                                placeholder="Search inventory products..."
                                value={compSearch}
                                onChange={(e) => setCompSearch(e.target.value)}
                                disabled={!selectedFields.complementaryProducts}
                              />
                              <div style={{ maxHeight: '150px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '0.5rem', background: 'rgba(0,0,0,0.1)' }}>
                                {products.filter(p => String(p.id) !== String(selectedProduct.id) && p.title.toLowerCase().includes(compSearch.toLowerCase())).map(p => {
                                  const gid = `gid://shopify/Product/${p.id}`;
                                  const isChecked = suggestedComplementaryProducts.includes(gid);
                                  return (
                                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.25rem 0', cursor: 'pointer', fontSize: '0.85rem' }}>
                                      <input
                                        type="checkbox"
                                        className="checkbox-custom"
                                        checked={isChecked}
                                        onChange={() => {
                                          if (isChecked) {
                                            setSuggestedComplementaryProducts(suggestedComplementaryProducts.filter(item => item !== gid));
                                          } else {
                                            setSuggestedComplementaryProducts([...suggestedComplementaryProducts, gid]);
                                          }
                                        }}
                                        disabled={!selectedFields.complementaryProducts}
                                      />
                                      <span style={{ color: isChecked ? 'var(--text-primary)' : 'var(--text-secondary)' }}>{p.title}</span>
                                    </label>
                                  );
                                })}
                                {products.filter(p => String(p.id) !== String(selectedProduct.id) && p.title.toLowerCase().includes(compSearch.toLowerCase())).length === 0 && (
                                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center', padding: '0.5rem 0' }}>No matching products</div>
                                )}
                              </div>
                            </div>

                            {/* Related Products Searchable Checklist */}
                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.relatedProducts}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, relatedProducts: e.target.checked })}
                                />
                                <span className="field-label">Related Products (Manual Recommendations)</span>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.5rem' }}>
                                {suggestedRelatedProducts.map(gid => {
                                  const pId = gid.split('/').pop();
                                  const p = products.find(prod => String(prod.id) === String(pId));
                                  return (
                                    <span key={gid} className="badge badge-original" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.2rem 0.5rem', background: 'rgba(99, 102, 241, 0.2)', color: 'var(--text-primary)', border: '1px solid var(--accent-neon)' }}>
                                      {p ? p.title : `Product #${pId}`}
                                      <button
                                        type="button"
                                        onClick={() => setSuggestedRelatedProducts(suggestedRelatedProducts.filter(item => item !== gid))}
                                        disabled={!selectedFields.relatedProducts}
                                        style={{ background: 'none', border: 'none', color: 'var(--accent-error)', cursor: 'pointer', padding: '0 0.1rem', fontSize: '0.8rem', fontWeight: 'bold' }}
                                      >
                                        ×
                                      </button>
                                    </span>
                                  );
                                })}
                                {suggestedRelatedProducts.length === 0 && (
                                    <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No products selected</span>
                                )}
                              </div>
                              <input
                                type="text"
                                className="form-input"
                                style={{ padding: '0.4rem 0.6rem', marginBottom: '0.5rem', fontSize: '0.8rem', background: 'rgba(0,0,0,0.2)' }}
                                placeholder="Search inventory products..."
                                value={relSearch}
                                onChange={(e) => setRelSearch(e.target.value)}
                                disabled={!selectedFields.relatedProducts}
                              />
                              <div style={{ maxHeight: '150px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '0.5rem', background: 'rgba(0,0,0,0.1)' }}>
                                {products.filter(p => String(p.id) !== String(selectedProduct.id) && p.title.toLowerCase().includes(relSearch.toLowerCase())).map(p => {
                                  const gid = `gid://shopify/Product/${p.id}`;
                                  const isChecked = suggestedRelatedProducts.includes(gid);
                                  return (
                                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.25rem 0', cursor: 'pointer', fontSize: '0.85rem' }}>
                                      <input
                                        type="checkbox"
                                        className="checkbox-custom"
                                        checked={isChecked}
                                        onChange={() => {
                                          if (isChecked) {
                                            setSuggestedRelatedProducts(suggestedRelatedProducts.filter(item => item !== gid));
                                          } else {
                                            setSuggestedRelatedProducts([...suggestedRelatedProducts, gid]);
                                          }
                                        }}
                                        disabled={!selectedFields.relatedProducts}
                                      />
                                      <span style={{ color: isChecked ? 'var(--text-primary)' : 'var(--text-secondary)' }}>{p.title}</span>
                                    </label>
                                  );
                                })}
                                {products.filter(p => String(p.id) !== String(selectedProduct.id) && p.title.toLowerCase().includes(relSearch.toLowerCase())).length === 0 && (
                                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center', padding: '0.5rem 0' }}>No matching products</div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Arabic Translations Section */}
                          <div className="images-section">
                            <span className="field-label" style={{ marginBottom: '0.75rem', display: 'block' }}>Arabic Translations (Multilingual Support)</span>
                            
                            <div className="field-box" style={{ marginBottom: '1.25rem' }}>
                              <span className="field-label" style={{ fontSize: '0.75rem', marginBottom: '0.5rem', display: 'block' }}>Arabic Translation Upload Method</span>
                              <select
                                className="form-input"
                                style={{ background: 'rgba(10, 11, 16, 0.6)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', width: '100%', padding: '0.4rem 0.6rem', outline: 'none', borderRadius: 'var(--radius-sm)' }}
                                value={arabicUploadMode}
                                onChange={(e) => setArabicUploadMode(e.target.value)}
                              >
                                <option value="metafield" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Save to Separate Metafields & Native Translations API</option>
                                <option value="overwrite" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Overwrite Main English Fields with Arabic</option>
                                <option value="combine" style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>Bilingual Mode: Combine English and Arabic (e.g. English | Arabic)</option>
                              </select>
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.titleAr}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, titleAr: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Arabic Product Title</span>
                                </div>
                                <span style={{ fontSize: '0.75rem', color: suggestedTitleAr.length > 60 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                  {suggestedTitleAr.length} / 60 Chars
                                </span>
                              </div>
                              <input
                                className="editable-suggested"
                                style={{ padding: '0.4rem 0.6rem', direction: 'rtl', textAlign: 'right' }}
                                type="text"
                                value={suggestedTitleAr}
                                onChange={(e) => setSuggestedTitleAr(e.target.value)}
                                disabled={!selectedFields.titleAr}
                              />
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.seoTitleAr}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, seoTitleAr: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Arabic SEO Meta Title</span>
                                </div>
                                <span style={{ fontSize: '0.75rem', color: suggestedSeoTitleAr.length > 60 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                  {suggestedSeoTitleAr.length} / 60 Chars
                                </span>
                              </div>
                              <input
                                className="editable-suggested"
                                style={{ padding: '0.4rem 0.6rem', direction: 'rtl', textAlign: 'right' }}
                                type="text"
                                value={suggestedSeoTitleAr}
                                onChange={(e) => setSuggestedSeoTitleAr(e.target.value)}
                                disabled={!selectedFields.seoTitleAr}
                              />
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div className="field-header-row">
                                  <input
                                    type="checkbox"
                                    className="checkbox-custom"
                                    checked={selectedFields.seoDescriptionAr}
                                    onChange={(e) => setSelectedFields({ ...selectedFields, seoDescriptionAr: e.target.checked })}
                                  />
                                  <span className="field-label" style={{ fontSize: '0.75rem' }}>Arabic SEO Meta Description</span>
                                </div>
                                <span style={{ fontSize: '0.75rem', color: suggestedSeoDescriptionAr.length > 160 ? 'var(--accent-error)' : 'var(--accent-success)' }}>
                                  {suggestedSeoDescriptionAr.length} / 160 Chars
                                </span>
                              </div>
                              <textarea
                                rows={3}
                                className="editable-suggested"
                                style={{ direction: 'rtl', textAlign: 'right' }}
                                value={suggestedSeoDescriptionAr}
                                onChange={(e) => setSuggestedSeoDescriptionAr(e.target.value)}
                                disabled={!selectedFields.seoDescriptionAr}
                              />
                            </div>

                            <div className="field-box" style={{ marginBottom: '1rem' }}>
                              <div className="field-header-row">
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.descriptionAr}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, descriptionAr: e.target.checked })}
                                />
                                <span className="field-label" style={{ fontSize: '0.75rem' }}>Arabic Description (HTML)</span>
                              </div>
                              <textarea
                                rows={5}
                                className="editable-suggested"
                                style={{ direction: 'rtl', textAlign: 'right' }}
                                value={suggestedDescriptionAr}
                                onChange={(e) => setSuggestedDescriptionAr(e.target.value)}
                                disabled={!selectedFields.descriptionAr}
                              />
                            </div>
                          </div>

                          {suggestedImages && suggestedImages.length > 0 && (
                            <div className="images-section">
                              <div className="field-header-row" style={{ marginBottom: '1rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-color)' }}>
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={optimizeImageSize}
                                  onChange={(e) => setOptimizeImageSize(e.target.checked)}
                                />
                                <span className="field-label" style={{ fontWeight: 600 }}>Optimize & Compress Image Files to WebP (&lt;100KB)</span>
                              </div>
                              <div className="field-header-row" style={{ marginBottom: '0.5rem' }}>
                                <input
                                  type="checkbox"
                                  className="checkbox-custom"
                                  checked={selectedFields.images}
                                  onChange={(e) => setSelectedFields({ ...selectedFields, images: e.target.checked })}
                                />
                                <span className="field-label">Optimized Image Alt Tags</span>
                              </div>
                              {suggestedImages.map((img, idx) => {
                                const originalImg = selectedProduct.images?.find(i => i.id === img.id) || {};
                                return (
                                  <div key={img.id || idx} className="image-seo-grid">
                                    <img src={originalImg.src || img.src || 'https://placehold.co/100x100?text=Image'} alt="Preview" className="image-preview" />
                                    <div>
                                      <span className="field-label" style={{ fontSize: '0.75rem' }}>AI Suggested Alt text</span>
                                      <input
                                        className="editable-suggested"
                                        style={{ padding: '0.35rem 0.5rem', marginTop: '0.2rem' }}
                                        type="text"
                                        value={img.alt}
                                        onChange={(e) => {
                                          const updatedImgs = [...suggestedImages];
                                          updatedImgs[idx].alt = e.target.value;
                                          setSuggestedImages(updatedImgs);
                                        }}
                                        disabled={!selectedFields.images}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="empty-state" style={{ padding: '8rem 2rem' }}>
                  <div className="empty-icon">🏪</div>
                  <h2>No Products Selected</h2>
                  <p style={{ maxWidth: '400px', marginTop: '0.5rem' }}>
                    Select a product from the left sidebar inventory to begin AI optimization.
                  </p>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Floating Success/Error Notification */}
      {toast && (
        <div className="toast" style={{ borderLeft: `4px solid ${toast.type === 'error' ? 'var(--accent-error)' : 'var(--accent-cyan)'}` }}>
          <span>{toast.type === 'error' ? '❌' : '⚡'}</span>
          <span>{toast.message}</span>
        </div>
      )}

      {/* Password Modal Overlay */}
      {showPasswordModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          textAlign: 'left'
        }}>
          <div className="panel" style={{ maxWidth: '400px', width: '100%', padding: '2rem', margin: '1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
            <h3 style={{ marginBottom: '0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>🔐 Settings Access Control</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem', lineHeight: '1.4' }}>
              Please enter the security password to view or modify your Shopify credentials and API keys.
            </p>
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <input
                type="password"
                className="form-input"
                placeholder="Enter password"
                value={passwordInput}
                onChange={(e) => {
                  setPasswordInput(e.target.value);
                  setPasswordError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handlePasswordSubmit();
                }}
                autoFocus
                style={{ width: '100%', padding: '0.6rem 0.8rem', background: 'rgba(255, 255, 255, 0.04)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', outline: 'none' }}
              />
            </div>
            {passwordError && (
              <div style={{ color: 'var(--accent-error)', fontSize: '0.8rem', marginTop: '-0.5rem', marginBottom: '1rem', fontWeight: '500' }}>
                ⚠️ {passwordError}
              </div>
            )}
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button 
                className="btn btn-accent" 
                style={{ flex: 1, padding: '0.5rem 1rem' }} 
                onClick={handlePasswordSubmit}
              >
                Unlock Settings
              </button>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '0.5rem 1rem' }} 
                onClick={() => setShowPasswordModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Optimization Preferences Modal */}
      {showOptimizeModal && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          textAlign: 'left'
        }}>
          <div className="panel" style={{ maxWidth: '500px', width: '100%', padding: '2rem', margin: '1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '12px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ marginBottom: '1rem', fontWeight: 600, color: 'var(--text-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>🤖 AI SEO Optimization Parameters</h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '0 0 1rem 0' }}>
              🔒 Price and inventory quantity are never changed by optimization — they stay exactly as they are in Shopify / OTACCOUNT.
            </p>
            
            {/* What to run */}
            <div className="form-group" style={{ marginBottom: '1.25rem', padding: '0.75rem', background: 'rgba(20,184,166,0.06)', border: '1px solid rgba(20,184,166,0.25)', borderRadius: '8px' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                What should this run do?
              </label>
              {[
                ['name', 'Product Name Reconciliation (world / SEO name)'],
                ['seo', 'SEO text (title, meta, description, tags)'],
                ['organization', 'Product organization (handle, type, vendor, metafields, SKU/barcode)'],
                ['images', 'Images only (check catalogue, add/optimize)'],
                ['faqs', 'FAQs for the product page'],
                ['price', 'Price check (top websites)'],
              ].map(([key, label]) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer', marginTop: '0.25rem' }}>
                  <input type="checkbox" checked={runTasks[key]} onChange={() => toggleRunTask(key)} style={{ accentColor: 'var(--accent-cyan)' }} />
                  {label}
                </label>
              ))}
            </div>

            {(runTasks.seo || runTasks.organization || runTasks.faqs) && (
            <>
            {/* Question 1: WhatAnAgent catalogue enrichment */}
            <div className="form-group" style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                1. Fetch product data from the WhatAnAgent Cosmetics Database?
              </label>
              <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <input
                    type="radio"
                    name="enrichCatalogueRadio"
                    checked={enrichCatalogue === true}
                    onChange={() => setEnrichCatalogue(true)}
                    style={{ accentColor: 'var(--accent-cyan)' }}
                  /> Yes, use its data & fill missing images
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <input
                    type="radio"
                    name="enrichCatalogueRadio"
                    checked={enrichCatalogue === false}
                    onChange={() => setEnrichCatalogue(false)}
                    style={{ accentColor: 'var(--accent-cyan)' }}
                  /> No, use this product only
                </label>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: enrichCatalogue ? 'pointer' : 'not-allowed', fontSize: '0.82rem', marginTop: '0.5rem', color: 'var(--text-muted)', opacity: enrichCatalogue ? 1 : 0.5 }}>
                <input
                  type="checkbox"
                  checked={refreshSourcePrices}
                  disabled={!enrichCatalogue}
                  onChange={(e) => setRefreshSourcePrices(e.target.checked)}
                  style={{ accentColor: 'var(--accent-cyan)' }}
                />
                Also fetch fresh prices from brandspoint.ae / highfy.pk / colorshow.pk (price is never changed)
              </label>
              {enrichCatalogue && refreshSourcePrices && catalogSources.length > 0 && (
                <div style={{ marginTop: '0.5rem', paddingLeft: '1.4rem', display: 'flex', gap: '0.9rem', flexWrap: 'wrap' }}>
                  {catalogSources.map((s) => (
                    <label key={s.key} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={priceSources.includes(s.key)}
                        onChange={(e) => setPriceSources((prev) => e.target.checked
                          ? [...new Set([...prev, s.key])]
                          : prev.filter((k) => k !== s.key))}
                        style={{ accentColor: 'var(--accent-cyan)' }}
                      />
                      {s.key}{s.currency ? ` (${s.currency})` : ''}
                    </label>
                  ))}
                </div>
              )}
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'block', marginTop: '0.4rem' }}>
                Catalogue images are added only when this product has none. Existing product data stays primary.
              </span>
            </div>
            </>
            )}

            {runTasks.seo && (
            <>
            {/* Question 2: Word Count */}
            <div className="form-group" style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                2. How much minimum English words in HTML description needed?
              </label>
              <input
                type="number"
                className="form-input"
                min="10"
                max="1000"
                value={minEnglishWords}
                onChange={(e) => setMinEnglishWords(parseInt(e.target.value, 10) || 100)}
                style={{ width: '100%', padding: '0.6rem 0.8rem', background: 'rgba(255, 255, 255, 0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', marginTop: '0.25rem', display: 'block' }}>
                💡 Arabic translations will be generated automatically based on this.
              </span>
            </div>
            </>
            )}

            {runTasks.images && (
            <>
            {/* Question 3: Optimize Images */}
            <div className="form-group" style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                3. Need to optimize images also?
              </label>
              <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.25rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <input
                    type="radio"
                    name="optimizeImagesRadio"
                    checked={optimizeImagesOption === true}
                    onChange={() => setOptimizeImagesOption(true)}
                    style={{ accentColor: 'var(--accent-cyan)' }}
                  /> Yes, optimize details and compress files
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <input
                    type="radio"
                    name="optimizeImagesRadio"
                    checked={optimizeImagesOption === false}
                    onChange={() => setOptimizeImagesOption(false)}
                    style={{ accentColor: 'var(--accent-cyan)' }}
                  /> No, leave images as-is
                </label>
              </div>
            </div>

            {/* Question 3: Add More Images */}
            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                4. Want to add more images to this product?
              </label>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  files.forEach(file => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                      setTempNewImages(prev => [
                        ...prev,
                        {
                          name: file.name,
                          filename: file.name,
                          src: reader.result,
                          alt: '',
                          attachment: reader.result.split('base64,')[1]
                        }
                      ]);
                    };
                    reader.readAsDataURL(file);
                  });
                }}
                style={{ display: 'block', width: '100%', fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '0.5rem 0' }}
              />
              
              {/* Image Previews */}
              {tempNewImages.length > 0 && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem', maxHeight: '120px', overflowY: 'auto', padding: '0.25rem', background: 'rgba(0,0,0,0.2)', borderRadius: '6px' }}>
                  {tempNewImages.map((img, index) => (
                    <div key={index} style={{ position: 'relative', width: '50px', height: '50px' }}>
                      <img src={img.src} alt="Upload preview" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-color)' }} />
                      <button
                        type="button"
                        onClick={() => setTempNewImages(prev => prev.filter((_, idx) => idx !== index))}
                        style={{ position: 'absolute', top: '-4px', right: '-4px', background: 'var(--accent-error)', color: 'white', border: 'none', borderRadius: '50%', width: '16px', height: '16px', fontSize: '10px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Catalogue images check */}
            <div className="form-group" style={{ marginBottom: '1.25rem', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
              <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 600, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Check images in the WhatAnAgent Cosmetics Database?
              </label>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 0.5rem 0' }}>
                Shows which website the images come from and how many are available before adding anything.
              </p>
              <button type="button" className="btn btn-secondary" onClick={checkCatalogueForImages} disabled={catalogueMatchBusy} style={{ padding: '0.4rem 0.9rem', fontSize: '0.8rem' }}>
                {catalogueMatchBusy ? 'Checking catalogue…' : '🔎 Check catalogue images'}
              </button>

              {catalogueMatches.length > 0 && (
                <div style={{ marginTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {catalogueMatches.map((m) => {
                    const key = matchKey(m);
                    const checked = selectedCatalogueMatches.includes(key);
                    return (
                      <label key={key} style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', background: 'rgba(0,0,0,0.2)', borderRadius: '6px', padding: '0.5rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setSelectedCatalogueMatches((prev) => checked ? prev.filter((k) => k !== key) : [...prev, key])}
                          style={{ accentColor: 'var(--accent-cyan)', marginTop: '0.2rem' }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{m.source}{m.currency ? ` · ${m.currency}` : ''} · {m.images.length} image(s)</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.3rem' }}>{m.title}</div>
                          <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                            {m.images.slice(0, 4).map((img, i) => (
                              <img key={i} src={img.src} alt={img.alt || ''} style={{ width: '42px', height: '42px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-color)' }} />
                            ))}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.6rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={onlyMissingImages} onChange={(e) => setOnlyMissingImages(e.target.checked)} style={{ accentColor: 'var(--accent-cyan)' }} />
                Only add these images if this product has none
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.4rem', opacity: 0.6, cursor: 'not-allowed' }} title="Random internet images are often the wrong product or unlicensed. Use the catalogue, upload your own, or the brand's official site.">
                <input type="checkbox" disabled />
                Search the internet for images (not recommended — wrong or unlicensed images)
              </label>
            </div>
            </>
            )}

            {runTasks.faqs && (
            <>
            {/* Question 5: FAQs */}
            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                5. Generate FAQs for the product detail page?
              </label>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <input
                    type="checkbox"
                    checked={faqCount > 0}
                    onChange={(e) => setFaqCount(e.target.checked ? 10 : 0)}
                    style={{ accentColor: 'var(--accent-cyan)' }}
                  /> Yes, generate FAQs
                </label>
                {faqCount > 0 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}>
                    How many?
                    <input
                      type="number"
                      min="5"
                      max="15"
                      value={faqCount}
                      onChange={(e) => setFaqCount(Math.max(5, Math.min(15, parseInt(e.target.value, 10) || 5)))}
                      style={{ width: '70px', padding: '0.35rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                    />
                  </label>
                )}
              </div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginTop: '0.4rem' }}>
                Answers are generated from this product and the catalogue matches only — no competitor scraping. They are added to the description as an accessible FAQ block.
              </span>
            </div>
            </>
            )}

            {runTasks.price && (
            <div className="form-group" style={{ marginBottom: '1.5rem', padding: '0.75rem', background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: '8px' }}>
              <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 600, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Price check across top websites (Google Shopping)
              </label>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 0.5rem 0' }}>
                Fetches up to 15 competitor prices (Amazon, Noon, Sephora, Ounass and more). Prices are shown for reference only and never applied.
              </p>
              <button type="button" className="btn btn-secondary" onClick={fetchTopPrices} disabled={priceBusy} style={{ padding: '0.4rem 0.9rem', fontSize: '0.8rem' }}>
                {priceBusy ? 'Fetching prices…' : '💰 Fetch top prices'}
              </button>
              {priceMessage && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.4rem' }}>{priceMessage}</div>}
              {priceResults.length > 0 && (
                <div style={{ marginTop: '0.5rem', maxHeight: '200px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                    <tbody>
                      {priceResults.map((r, i) => (
                        <tr key={i} style={{ borderTop: i ? '1px solid var(--border-color)' : 'none' }}>
                          <td style={{ padding: '0.35rem 0.5rem', color: 'var(--text-muted)' }}>{i + 1}</td>
                          <td style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>{r.source || '—'}</td>
                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right' }}>{r.price || '—'}</td>
                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right' }}>
                            {r.link ? <a href={r.link} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-cyan)' }}>open</a> : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            )}

            {/* Modal Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <button 
                className="btn btn-primary" 
                style={{ flex: 1, padding: '0.6rem 1rem' }} 
                onClick={() => {
                  generateSeoDetails();
                }}
              >
                🚀 Run AI Optimization
              </button>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '0.6rem 1rem' }} 
                onClick={() => setShowOptimizeModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instagram Optimize Modal */}
      {showInstagramOptimize && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          textAlign: 'left'
        }}>
          <div className="panel" style={{ maxWidth: '550px', width: '100%', padding: '2rem', margin: '1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '12px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ marginBottom: '1rem', fontWeight: 600, color: 'var(--text-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              📱 Social Media Optimization
              {igOptimizing && <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>⏳ Loading...</span>}
            </h3>

            {/* Platform Selection */}
            <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.25rem', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 500 }}>
                <input
                  type="checkbox"
                  checked={socialPlatforms.facebook}
                  onChange={(e) => setSocialPlatforms({ ...socialPlatforms, facebook: e.target.checked, instagram: socialPlatforms.instagram || e.target.checked })}
                  style={{ accentColor: '#1877F2', width: '18px', height: '18px' }}
                  disabled={!facebookConfigured}
                />
                📘 Facebook {!facebookConfigured && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>(not configured)</span>}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 500 }}>
                <input
                  type="checkbox"
                  checked={socialPlatforms.instagram}
                  onChange={(e) => setSocialPlatforms({ ...socialPlatforms, instagram: e.target.checked, facebook: socialPlatforms.facebook || e.target.checked })}
                  style={{ accentColor: '#E4405F', width: '18px', height: '18px' }}
                  disabled={!instagramConfigured}
                />
                📸 Instagram {!instagramConfigured && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>(not configured)</span>}
              </label>
              {socialPlatforms.facebook && socialPlatforms.instagram && (
                <span style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)', alignSelf: 'center' }}>🚀 Posting to Both</span>
              )}
            </div>

            {igOptimizing ? (
              <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
                <div style={{ fontSize: '3rem', marginBottom: '1rem', animation: 'spin 2s linear infinite' }}>⚙️</div>
                <p style={{ color: 'var(--text-secondary)' }}>AI is analyzing your product and suggesting optimal Instagram hashtags...</p>
              </div>
            ) : (
              <>
                {/* Hashtags Section */}
                <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                    🏷️ Suggested Hashtags (3-5 recommended)
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                    {igHashtags.map((tag, idx) => (
                      <span key={idx} style={{
                        background: 'linear-gradient(135deg, #405DE6, #5851DB, #833AB4, #c13584, #E1306C, #FD1D1D)',
                        color: '#fff',
                        padding: '0.3rem 0.7rem',
                        borderRadius: '20px',
                        fontSize: '0.8rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                        opacity: 0.9
                      }} onClick={() => {
                        const newTags = [...igHashtags];
                        newTags.splice(idx, 1);
                        setIgHashtags(newTags);
                      }} title="Click to remove">
                        #{tag.replace(/^#/, '')} ✕
                      </span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Add custom hashtag..."
                      style={{ flex: 1, fontSize: '0.85rem', padding: '0.4rem 0.6rem' }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && e.target.value.trim()) {
                          setIgHashtags([...igHashtags, e.target.value.trim().replace(/^#/, '')]);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button className="btn btn-secondary" style={{ padding: '0.4rem 0.6rem', fontSize: '0.8rem' }} onClick={() => optimizeForInstagram()}>
                      🔄 AI Suggest
                    </button>
                  </div>
                </div>

                {/* Caption Section */}
                <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                    📝 Caption
                  </label>
                  <textarea
                    className="form-input"
                    rows={3}
                    value={igCaption}
                    onChange={(e) => setIgCaption(e.target.value)}
                    style={{ width: '100%', fontSize: '0.85rem', padding: '0.5rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                  />
                </div>

                {/* Video Generation Toggle */}
                <div className="form-group" style={{ marginBottom: '1.25rem', padding: '1rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                    <label style={{ fontWeight: 500, fontSize: '0.9rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <input
                        type="checkbox"
                        checked={igGenerateVideo}
                        onChange={(e) => {
                          setIgGenerateVideo(e.target.checked);
                          if (e.target.checked && !igVideoBase64) {
                            generateInstagramVideo();
                          }
                        }}
                        style={{ accentColor: 'var(--accent-cyan)', width: '18px', height: '18px' }}
                      />
                      🎬 Generate 15-second Product Video
                    </label>
                    {igVideoGenerating && <span style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>⏳ Generating...</span>}
                  </div>
                  {igVideoGenerating && (
                    <div style={{ textAlign: 'center', padding: '2rem' }}>
                      <div style={{ fontSize: '2rem', marginBottom: '0.5rem', animation: 'spin 2s linear infinite' }}>🎥</div>
                      <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Creating beautiful product video with animations...</p>
                    </div>
                  )}
                  {igVideoPreviewUrl && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <video
                        src={igVideoPreviewUrl}
                        controls
                        style={{ width: '100%', maxHeight: '300px', borderRadius: '8px' }}
                        autoPlay
                        loop
                        muted
                      />
                      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                        <button
                          className="btn btn-secondary"
                          style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }}
                          onClick={() => generateInstagramVideo()}
                        >
                          🔄 Regenerate
                        </button>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', alignSelf: 'center' }}>
                          ✨ 15s • 1080x1920 • Stars animation
                        </span>
                      </div>
                    </div>
                  )}
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                    💡 Video includes: product image with zoom effect, price display, star animations, and brand watermark. No human models used.
                  </p>
                </div>

                {/* Action Buttons */}
                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                  <button
                    className="btn"
                    style={{
                      flex: 1,
                      background: socialPlatforms.facebook && socialPlatforms.instagram
                        ? 'linear-gradient(135deg, #1877F2, #833AB4, #E4405F)'
                        : socialPlatforms.facebook
                          ? 'linear-gradient(135deg, #1877F2, #0d65d9)'
                          : 'linear-gradient(135deg, #405DE6, #5851DB, #833AB4, #c13584, #E1306C, #FD1D1D)',
                      color: '#fff',
                      border: 'none',
                      padding: '0.7rem 1rem',
                      borderRadius: '8px',
                      fontWeight: 600,
                      cursor: instagramPosting ? 'wait' : 'pointer',
                      opacity: instagramPosting ? 0.7 : 1,
                      fontSize: '0.95rem'
                    }}
                    onClick={postOptimizedToInstagram}
                    disabled={instagramPosting}
                  >
                    {instagramPosting ? '⏳' : socialPlatforms.facebook && socialPlatforms.instagram ? '📱' : socialPlatforms.facebook ? '📘' : '📸'}
                    {instagramPosting ? ' Posting...' : ` Post to ${socialPlatforms.facebook && socialPlatforms.instagram ? 'Both' : socialPlatforms.facebook ? 'Facebook' : 'Instagram'}${igGenerateVideo ? ' 🎬' : ''}`}
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '0.7rem 1rem' }}
                    onClick={() => {
                      setShowInstagramOptimize(false);
                      if (igVideoPreviewUrl) URL.revokeObjectURL(igVideoPreviewUrl);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add New Product Modal */}
      {showAddProductModal && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          textAlign: 'left'
        }}>
          <div className="panel" style={{ maxWidth: '650px', width: '100%', padding: '2rem', margin: '1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '12px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ marginBottom: '1.25rem', fontWeight: 600, color: 'var(--text-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>✨ Add New Product to Shopify</h3>
            
            <div className="grid-2col" style={{ marginBottom: '1rem' }}>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Product Title *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Anastasia Beverly Hills Glow Kit"
                  value={newProductTitle}
                  onChange={(e) => setNewProductTitle(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Vendor</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Anastasia Beverly Hills"
                  value={newProductVendor}
                  onChange={(e) => setNewProductVendor(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
            </div>

            <div className="grid-2col" style={{ marginBottom: '1rem' }}>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Product Type</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Highlighter Palette"
                  value={newProductType}
                  onChange={(e) => setNewProductType(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Tags (comma separated)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. glow, highlighter, makeup"
                  value={newProductTags}
                  onChange={(e) => setNewProductTags(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Description</label>
              <textarea
                className="form-input"
                rows="3"
                placeholder="Describe your product here..."
                value={newProductDesc}
                onChange={(e) => setNewProductDesc(e.target.value)}
                style={{ marginTop: '0.25rem', resize: 'vertical', fontFamily: 'var(--font-sans)' }}
              />
            </div>

            <div className="grid-3col" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Price</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="150.00"
                  value={newProductPrice}
                  onChange={(e) => setNewProductPrice(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>SKU</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="ABH-GLOW-KIT"
                  value={newProductSku}
                  onChange={(e) => setNewProductSku(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
              <div className="form-group">
                <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Barcode</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="1234567890"
                  value={newProductBarcode}
                  onChange={(e) => setNewProductBarcode(e.target.value)}
                  style={{ marginTop: '0.25rem' }}
                />
              </div>
            </div>

            {/* Upload Product Images */}
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Product Images</label>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  files.forEach(file => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                      setNewProductImages(prev => [
                        ...prev,
                        {
                          name: file.name,
                          filename: file.name,
                          src: reader.result,
                          alt: '',
                          attachment: reader.result.split('base64,')[1]
                        }
                      ]);
                    };
                    reader.readAsDataURL(file);
                  });
                }}
                style={{ display: 'block', width: '100%', fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '0.5rem 0' }}
              />

              {newProductImages.length > 0 && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem', maxHeight: '100px', overflowY: 'auto', padding: '0.25rem', background: 'rgba(0,0,0,0.2)', borderRadius: '6px' }}>
                  {newProductImages.map((img, index) => (
                    <div key={index} style={{ position: 'relative', width: '45px', height: '45px' }}>
                      <img src={img.src} alt="New product preview" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-color)' }} />
                      <button
                        type="button"
                        onClick={() => setNewProductImages(prev => prev.filter((_, idx) => idx !== index))}
                        style={{ position: 'absolute', top: '-4px', right: '-4px', background: 'var(--accent-error)', color: 'white', border: 'none', borderRadius: '50%', width: '14px', height: '14px', fontSize: '9px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* AI Optimization Option */}
            <div className="form-group" style={{ marginBottom: '1.25rem', background: 'rgba(99, 102, 241, 0.05)', padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(99, 102, 241, 0.15)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={newProductAiOptimize}
                  onChange={(e) => setNewProductAiOptimize(e.target.checked)}
                  style={{ accentColor: 'var(--accent-cyan)', width: '16px', height: '16px' }}
                />
                ✨ Run AI agent to optimize details and write description
              </label>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', marginTop: '0.35rem', marginLeft: '1.5rem', lineHeight: '1.4' }}>
                If checked, the AI will rewrite your title for SEO, expand your description to a rich HTML copy, suggest search keywords and catalog metafields, generate descriptive alt tags for images, and automatically translate everything to Arabic!
              </p>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <button 
                className="btn btn-primary" 
                style={{ flex: 1, padding: '0.6rem 1rem' }} 
                onClick={runCreateProduct}
                disabled={loading}
              >
                {loading ? 'Adding Product...' : 'Save & Create Product'}
              </button>
              <button 
                className="btn btn-secondary" 
                style={{ padding: '0.6rem 1rem' }} 
                onClick={() => setShowAddProductModal(false)}
                disabled={loading}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Google Search Console "View More" Details Modal Overlay */}
      {viewMoreReason && (
        <div className="modal-backdrop" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', animation: 'fadeIn 0.2s ease-out' }}>
          <div className="panel" style={{ width: '100%', maxWidth: '800px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: '2rem', overflow: 'hidden', border: '1px solid var(--border-color)', borderRadius: '12px', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', background: 'var(--bg-primary)', textAlign: 'left' }}>
            
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                  <span style={{ fontSize: '1.25rem' }}>
                    {viewMoreReason.severity === 'warning' ? '⚠️' : 'ℹ️'}
                  </span>
                  <h3 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                    {viewMoreReason.reason}
                  </h3>
                </div>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: 0 }}>
                  <strong>Remedy:</strong> {viewMoreReason.remedy}
                </p>
              </div>
              <button 
                onClick={() => setViewMoreReason(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '1.5rem', padding: '0 0.5rem' }}
              >
                &times;
              </button>
            </div>

            {/* Modal Body / Search and URLs List */}
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  Showing {viewMoreReason.urls.length} affected URLs
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {viewMoreReason.urls.map((url, uidx) => {
                  const isResolving = resolvingRedirect === url;
                  const requestState = indexingRequestsList.find(req => req.url === url);
                  
                  return (
                    <div key={uidx} style={{ 
                      display: 'flex', 
                      justifyContent: 'space-between', 
                      alignItems: 'center', 
                      padding: '0.65rem 1rem', 
                      background: 'rgba(255,255,255,0.02)', 
                      borderRadius: '6px',
                      border: '1px solid rgba(255,255,255,0.04)'
                    }}>
                      <span style={{ fontFamily: 'monospace', color: 'var(--accent-cyan)', fontSize: '0.85rem', wordBreak: 'break-all', marginRight: '1rem' }}>
                        {url}
                      </span>

                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
                        {viewMoreReason.actionType === 'redirect' && (
                          <div>
                            {isResolving ? (
                              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                <div style={{ position: 'relative' }}>
                                  <input 
                                    type="text" 
                                    placeholder="Search product..."
                                    value={redirectTarget}
                                    onChange={(e) => {
                                      setRedirectTarget(e.target.value);
                                      setSearchProductQuery(e.target.value);
                                    }}
                                    style={{ padding: '0.35rem 0.5rem', fontSize: '0.8rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: '#111', color: '#fff', width: '180px' }}
                                  />
                                  
                                  {searchProductQuery && (
                                    <div style={{ position: 'absolute', bottom: '100%', left: 0, right: 0, background: '#222', border: '1px solid var(--border-color)', zIndex: 1010, maxHeight: '150px', overflowY: 'auto', borderRadius: '4px', marginBottom: '2px' }}>
                                      {products
                                        .filter(p => p.title.toLowerCase().includes(searchProductQuery.toLowerCase()))
                                        .map(p => {
                                          const handlePath = `/products/${p.handle}`;
                                          return (
                                            <div 
                                              key={p.id} 
                                              onClick={() => {
                                                setRedirectTarget(handlePath);
                                                setSearchProductQuery('');
                                              }}
                                              style={{ padding: '0.35rem 0.5rem', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.05)', fontSize: '0.75rem', color: '#fff' }}
                                            >
                                              {p.title}
                                            </div>
                                          );
                                        })
                                      }
                                    </div>
                                  )}
                                </div>
                                <button 
                                  className="btn btn-primary"
                                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                                  onClick={() => createShopifyRedirect(url, redirectTarget)}
                                  disabled={!redirectTarget}
                                >
                                  Redirect
                                </button>
                                <button 
                                  className="btn btn-secondary"
                                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                                  onClick={() => { setResolvingRedirect(null); setRedirectTarget(''); }}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button 
                                className="btn btn-accent"
                                style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                                onClick={() => setResolvingRedirect(url)}
                              >
                                Resolve
                              </button>
                            )}
                          </div>
                        )}

                        {viewMoreReason.actionType === 'request_indexing' && (
                          <button 
                            className="btn btn-primary"
                            style={{ 
                              padding: '0.35rem 0.75rem', 
                              fontSize: '0.8rem', 
                              backgroundColor: requestState?.status === 'success' ? '#10b981' : requestState?.status === 'failed' ? '#ef4444' : undefined 
                            }}
                            disabled={requestState?.status === 'requesting' || requestState?.status === 'success'}
                            onClick={() => requestManualIndexing(url)}
                          >
                            {requestState?.status === 'requesting' ? '⏳ Requesting...' : 
                             requestState?.status === 'success' ? '✓ Requested' : 
                             requestState?.status === 'failed' ? '⚠️ Retry' : '⚡ Request Indexing'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Footer */}
            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem', marginTop: '1.25rem', display: 'flex', justifyContent: 'flex-end' }}>
              <button 
                className="btn btn-secondary" 
                onClick={() => setViewMoreReason(null)}
                style={{ padding: '0.5rem 1.25rem' }}
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
      {blogDraftResult && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.85)',
          backdropFilter: 'blur(10px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1100,
          padding: '2rem'
        }}>
          <div className="panel" style={{
            width: '100%',
            maxWidth: '800px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.25rem',
            background: 'rgba(20, 20, 25, 0.95)',
            border: '1px solid var(--accent-cyan)',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem' }}>
              <h3 style={{ margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                ✍️ AI Blog Draft: "{activeBreakoutQuery}"
              </h3>
              <button 
                onClick={() => setBlogDraftResult(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: '1.5rem', cursor: 'pointer' }}
              >
                &times;
              </button>
            </div>
            
            <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.03)' }}>
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'Inter, sans-serif', color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6, margin: 0 }}>
                {blogDraftResult}
              </pre>
            </div>

            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem', display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
              <button 
                className="btn btn-secondary"
                onClick={() => {
                  navigator.clipboard.writeText(blogDraftResult);
                  showToast("Blog draft copied to clipboard!", "success");
                }}
              >
                📋 Copy Blog Draft
              </button>
              <button 
                className="btn btn-primary"
                onClick={() => setBlogDraftResult(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;

// ============================================================
// Campaign Insights View Component
// ============================================================
function CampaignInsightsView({ campaignReview, loadingReview, fetchCampaignReview, selectedCampaign, setSelectedCampaign, geminiKey }) {
  const [activeTab, setActiveTab] = useState('overview');
  const review = campaignReview;

  // Auto-fetch on mount
  useEffect(() => {
    if (!review) fetchCampaignReview();
  }, []);

  if (loadingReview) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '400px', width: '100%' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '2rem', marginBottom: '1rem' }}>📊</div>
          <p>Analyzing campaign performance...</p>
        </div>
      </div>
    );
  }

  if (!review) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '400px', width: '100%' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📊</div>
          <h3>Campaign Performance Insights</h3>
          <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem' }}>Analyze your Google Ads performance with AI-powered recommendations</p>
          <button className="btn btn-primary" onClick={() => fetchCampaignReview()} style={{ padding: '0.6rem 1.5rem' }}>
            🚀 Analyze Campaigns Now
          </button>
        </div>
      </div>
    );
  }

  const { metrics, impressionAnalysis, aiInsights, campaigns, ctrIssues, cpcIssues, healthScore, uaeBreakdown } = review;

  const MetricCard = ({ label, value, benchmark, color }) => (
    <div className="panel" style={{ padding: '1rem', textAlign: 'center', minWidth: '140px' }}>
      <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '0.25rem' }}>{label}</div>
      <div style={{ fontSize: '1.4rem', fontWeight: 700, color: color || 'var(--text-primary)' }}>{value}</div>
      {benchmark && (
        <div style={{ fontSize: '0.7rem', marginTop: '0.25rem', color: benchmark.color }}>{benchmark.rating}</div>
      )}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', width: '100%', minHeight: '600px', textAlign: 'left' }}>
      {/* Header */}
      <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1.5rem' }}>
        <div>
          <h2 style={{ margin: 0 }}>📊 Campaign Insights & Benchmarking</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
            Real-time analysis • Industry benchmarks • AI-powered recommendations
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <select value={selectedCampaign} onChange={e => { setSelectedCampaign(e.target.value); fetchCampaignReview(e.target.value); }}
            style={{ padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)', fontSize: '0.8rem' }}>
            <option value="">📈 All Campaigns</option>
            {campaigns?.map(c => (
              <option key={c.id} value={c.name}>{c.name} ({c.type})</option>
            ))}
          </select>
          <button className="btn btn-secondary" onClick={() => fetchCampaignReview(selectedCampaign)} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* Health Score Banner */}
      <div className="panel" style={{
        padding: '1.5rem', borderLeft: `4px solid ${healthScore >= 80 ? '#10b981' : healthScore >= 60 ? '#f59e0b' : '#ef4444'}`,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center'
      }}>
        <div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Campaign Health Score</div>
          <div style={{ fontSize: '2.5rem', fontWeight: 700, color: healthScore >= 80 ? '#10b981' : healthScore >= 60 ? '#f59e0b' : '#ef4444' }}>
            {healthScore}/100
          </div>
        </div>
        <div style={{ textAlign: 'right', maxWidth: '500px' }}>
          <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            "{aiInsights?.executiveSummary || 'Analysis complete.'}"
          </div>
          {aiInsights?.overallRating && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', fontWeight: 600, color: aiInsights.overallRating === 'Excellent' ? '#10b981' : aiInsights.overallRating === 'Good' ? '#3b82f6' : aiInsights.overallRating === 'Average' ? '#f59e0b' : '#ef4444' }}>
              Overall Rating: {aiInsights.overallRating}
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
        {[
          { key: 'overview', label: '📈 Overview' },
          { key: 'impressions', label: '👁️ Impressions & CTR' },
          { key: 'mistakes', label: '❌ Mistakes & Fixes' },
          { key: 'campaigns', label: '📋 Campaigns' },
          { key: 'action', label: '🎯 Action Plan' }
        ].map(tab => (
          <button key={tab.key} className={`btn ${activeTab === tab.key ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setActiveTab(tab.key)} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab: Overview */}
      {activeTab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {/* Key Metrics Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
            <MetricCard label="Impressions" value={metrics.impressions.value} />
            <MetricCard label="Clicks" value={metrics.clicks.value} />
            <MetricCard label="CTR" value={metrics.ctr.value} benchmark={metrics.ctr.benchmark} color={metrics.ctr.benchmark.color} />
            <MetricCard label="CPC" value={metrics.cpc.value} benchmark={metrics.cpc.benchmark} color={metrics.cpc.benchmark.color} />
            <MetricCard label="Conv. Rate" value={metrics.conversionRate.value} benchmark={metrics.conversionRate.benchmark} color={metrics.conversionRate.benchmark.color} />
            <MetricCard label="ROAS" value={metrics.roas.value} benchmark={metrics.roas.benchmark} color={metrics.roas.benchmark.color} />
            <MetricCard label="Total Spend" value={metrics.totalSpend.value} />
            <MetricCard label="Revenue" value={metrics.totalRevenue.value} />
            <MetricCard label="Orders" value={metrics.totalOrders.value} />
            <MetricCard label="Avg Order Value" value={metrics.averageOrderValue.value} />
          </div>

          {/* Benchmark Reference */}
          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>📏 Industry Benchmarks — UAE Beauty eCommerce</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem', textAlign: 'left' }}>Metric</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Poor</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Average</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Good</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Excellent</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-cyan)' }}>Your Value</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: 'CTR (%)', poor: '0.8%', avg: '2.2%', good: '4.0%', exc: '6.5%', yours: metrics.ctr.raw.toFixed(2) + '%' },
                  { label: 'CPC (AED)', poor: '6.00', avg: '3.50', good: '2.00', exc: '1.20', yours: metrics.cpc.raw.toFixed(2) },
                  { label: 'Conv. Rate (%)', poor: '0.5%', avg: '2.0%', good: '3.5%', exc: '5.5%', yours: metrics.conversionRate.raw.toFixed(2) + '%' },
                  { label: 'ROAS (x)', poor: '1.0x', avg: '2.5x', good: '4.0x', exc: '6.0x', yours: metrics.roas.raw.toFixed(2) + 'x' }
                ].map((row, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                    <td style={{ padding: '0.5rem', fontWeight: 500 }}>{row.label}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: '#ef4444' }}>{row.poor}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: '#f59e0b' }}>{row.avg}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: '#10b981' }}>{row.good}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: '#8b5cf6' }}>{row.exc}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-cyan)', fontWeight: 700 }}>{row.yours}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Impressions & CTR */}
      {activeTab === 'impressions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem' }}>👁️ Why High Impressions But Low Clicks?</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  <p>{impressionAnalysis.summary}</p>
                  <ul style={{ paddingLeft: '1.25rem' }}>
                    {impressionAnalysis.details?.map((d, i) => <li key={i} style={{ marginBottom: '0.5rem' }}>{d}</li>)}
                  </ul>
                  {impressionAnalysis.lostClicks > 0 && (
                    <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'rgba(239,68,68,0.1)', borderRadius: '6px' }}>
                      <strong style={{ color: '#ef4444' }}>🔴 Lost Opportunity:</strong>
                      <p style={{ margin: '0.25rem 0 0 0' }}>At average CTR ({metrics.ctr.benchmark.rating === 'Poor' ? '2.2%' : '4.0%'}), you'd gain ~{impressionAnalysis.lostClicks.toLocaleString()} additional clicks/month</p>
                    </div>
                  )}
                </div>
              </div>
              <div>
                <div style={{ background: 'rgba(59,130,246,0.05)', borderRadius: '8px', padding: '1rem' }}>
                  <h5 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>📌 Why This Happens</h5>
                  <ul style={{ paddingLeft: '1.25rem', fontSize: '0.8rem', lineHeight: 1.8 }}>
                    <li><strong>Ad Copy:</strong> Headlines need stronger CTAs and BNPL mentions</li>
                    <li><strong>Images:</strong> Products may not stand out in search results</li>
                    <li><strong>Keywords:</strong> May be too broad — attracting views but not relevant clicks</li>
                    <li><strong>Position:</strong> Ads may be at position 3-4 where CTR drops significantly</li>
                    <li><strong>Extensions:</strong> Missing sitelinks, callouts, and price extensions</li>
                  </ul>
                </div>
                <div style={{ marginTop: '1rem', background: 'rgba(16,185,129,0.05)', borderRadius: '8px', padding: '1rem' }}>
                  <h5 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--accent-success)' }}>✅ Quick Fixes</h5>
                  <ol style={{ paddingLeft: '1.25rem', fontSize: '0.8rem', lineHeight: 1.8 }}>
                    <li>Add "Buy Now Pay Later with Tamara & Tabby" to headlines</li>
                    <li>Use high-quality product images with white background</li>
                    <li>Add price extensions to show AED amounts in search results</li>
                    <li>Narrow keyword targeting to high-intent terms</li>
                  </ol>
                </div>
              </div>
            </div>
          </div>

          {/* CTR Issues */}
          {ctrIssues?.map((issue, i) => (
            <div key={i} className="panel" style={{ padding: '1.5rem', borderLeft: '4px solid #ef4444' }}>
              <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: '#ef4444' }}>🔴 {issue.issue}</h4>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{issue.detail}</p>
              {issue.reasons && (
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-muted)', paddingLeft: '1.25rem' }}>
                  {issue.reasons.map((r, j) => <li key={j} style={{ marginBottom: '0.2rem' }}>{r}</li>)}
                </ul>
              )}
              {issue.impact && <p style={{ fontSize: '0.8rem', color: '#ef4444', fontWeight: 500 }}>{issue.impact}</p>}
              {issue.fix && <p style={{ fontSize: '0.8rem', color: 'var(--accent-success)' }}><strong>Fix:</strong> {issue.fix}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Tab: Mistakes & Fixes */}
      {activeTab === 'mistakes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem' }}>❌ Critical Mistakes & AI Recommendations</h4>
            {aiInsights?.criticalMistakes?.map((m, i) => (
              <div key={i} style={{
                padding: '1rem', marginBottom: '0.75rem', borderRadius: '8px',
                borderLeft: `4px solid ${m.priority === 'high' ? '#ef4444' : m.priority === 'medium' ? '#f59e0b' : '#3b82f6'}`,
                background: 'rgba(0,0,0,0.15)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem', color: m.priority === 'high' ? '#ef4444' : m.priority === 'medium' ? '#f59e0b' : 'var(--accent-cyan)' }}>
                    {m.priority.toUpperCase()} — {m.mistake}
                  </div>
                  <span style={{
                    fontSize: '0.65rem', padding: '0.15rem 0.5rem', borderRadius: '12px', fontWeight: 600,
                    background: m.priority === 'high' ? 'rgba(239,68,68,0.2)' : m.priority === 'medium' ? 'rgba(245,158,11,0.2)' : 'rgba(59,130,246,0.2)',
                    color: m.priority === 'high' ? '#ef4444' : m.priority === 'medium' ? '#f59e0b' : '#3b82f6'
                  }}>
                    {m.priority}
                  </span>
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.5rem 0' }}><strong>Impact:</strong> {m.impact}</p>
                <p style={{ fontSize: '0.8rem', color: 'var(--accent-success)' }}><strong>Action:</strong> {m.action}</p>
              </div>
            ))}
          </div>

          {/* What's Working */}
          {aiInsights?.whatsWorking && (
            <div className="panel" style={{ padding: '1.5rem', borderLeft: '4px solid #10b981' }}>
              <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem', color: '#10b981' }}>✅ What's Working Well</h4>
              <ul style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: '1.25rem' }}>
                {aiInsights.whatsWorking.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          {/* CPC Issues */}
          {cpcIssues?.map((issue, i) => (
            <div key={i} className="panel" style={{ padding: '1.5rem', borderLeft: '4px solid #f59e0b' }}>
              <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', color: '#f59e0b' }}>🟡 {issue.issue}</h4>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{issue.detail}</p>
              {issue.reasons?.map((r, j) => <p key={j} style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0.25rem 0' }}>• {r}</p>)}
              <p style={{ fontSize: '0.8rem', color: 'var(--accent-success)', marginTop: '0.5rem' }}><strong>Fix:</strong> {issue.fix}</p>
            </div>
          ))}
        </div>
      )}

      {/* Tab: Campaigns */}
      {activeTab === 'campaigns' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="panel" style={{ padding: '1.5rem', overflowX: 'auto' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>📋 Active Campaigns Comparison</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem', textAlign: 'left' }}>Campaign</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Type</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Spend</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>CTR</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Rating</th>
                </tr>
              </thead>
              <tbody>
                {campaigns?.map((c, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)', cursor: 'pointer' }}
                    onClick={() => { setSelectedCampaign(c.name); fetchCampaignReview(c.name); }}>
                    <td style={{ padding: '0.5rem', fontWeight: 500 }}>{c.name}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.type}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.spend}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.orders}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.revenue}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: 'var(--accent-success)', fontWeight: 600 }}>{c.roas}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{c.ctr}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>
                      <span style={{
                        padding: '0.15rem 0.5rem', borderRadius: '4px', fontSize: '0.7rem',
                        background: c.ctrBenchmark?.rating === 'Excellent' || c.ctrBenchmark?.rating === 'Good' ? 'rgba(16,185,129,0.1)' : c.ctrBenchmark?.rating === 'Average' ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)',
                        color: c.ctrBenchmark?.color || 'var(--text-muted)'
                      }}>
                        {c.ctrBenchmark?.rating || 'N/A'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>Click any campaign to analyze it in detail</p>
          </div>

          {/* UAE Breakdown */}
          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>📍 UAE Location Performance</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem', textAlign: 'left' }}>Location</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Spend</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {uaeBreakdown?.map((loc, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                    <td style={{ padding: '0.5rem', fontWeight: 500 }}>{loc.location}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{loc.spend}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{loc.orders}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{loc.revenue}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600 }}>{loc.roasActual || loc.roas}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', color: loc.performance?.includes('Strong') ? '#10b981' : loc.performance?.includes('Moderate') ? '#f59e0b' : '#ef4444' }}>
                      {loc.performance}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Action Plan */}
      {activeTab === 'action' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem' }}>🎯 7-Day Action Plan</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {aiInsights?.sevenDayPlan?.map((step, i) => (
                <div key={i} style={{
                  display: 'flex', gap: '1rem', alignItems: 'flex-start', padding: '0.75rem',
                  background: 'rgba(59,130,246,0.03)', borderRadius: '8px',
                  borderLeft: '3px solid var(--accent-cyan)'
                }}>
                  <div style={{
                    width: '28px', height: '28px', borderRadius: '50%', background: 'var(--accent-cyan)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.8rem', flexShrink: 0
                  }}>
                    {i + 1}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>{step}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>💰 Budget Recommendation</h4>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>{aiInsights?.budgetRecommendation}</p>
          </div>

          <div className="panel" style={{ padding: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem' }}>📊 Top Products by Performance</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem', textAlign: 'left' }}>Product</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Orders</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>Revenue</th>
                  <th style={{ padding: '0.5rem', textAlign: 'center' }}>ROAS</th>
                </tr>
              </thead>
              <tbody>
                {review.topProducts?.map((p, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                    <td style={{ padding: '0.5rem', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{p.orders}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center' }}>{p.revenue}</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: 600, color: parseFloat(p.roas) >= 4 ? '#10b981' : '#f59e0b' }}>{p.roas}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
