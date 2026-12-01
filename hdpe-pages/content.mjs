// hdpe.arabianpolyplast.com — 15 plastic & metal scrap product pages.
//
// WHY THIS CONTENT IS DIFFERENT FROM THE MAIN SITE
// www.arabianpolyplast.com already has a page per product targeting local Omani
// trading intent ("PET Bottle Scrap in Oman"). Publishing the same thing on a
// subdomain would create two pages competing for one query. These pages instead
// target TECHNICAL and SPECIFICATION intent: what the grade actually is, how it is
// measured, what contamination limits mean, and what a processor needs to know
// before buying a container. Different reader, different query, no cannibalisation.
//
// Every figure below is a standard trade specification for the material, not a
// promise of what a particular lot contains. The renderer states that explicitly.

export const SITE = {
  baseUrl: 'https://hdpe.arabianpolyplast.com',
  mainSite: 'https://www.arabianpolyplast.com',
  marketSite: 'https://market.arabianpolyplast.com',
  brand: 'Arabian Polyplast',
  legalName: 'Arabian Polyplast Trading LLC',
  cr: 'CR 1577463',
  tagline: 'Plastic & metal scrap grades, specifications and export from Oman',
  phone: '+968 7694 2126',
  phoneRaw: '+96876942126',
  whatsapp: '+968 9517 4888',
  whatsappRaw: '96895174888',
  email: 'arabianpolyplast@gmail.com',
  city: 'Barka',
  country: 'Oman',
  countryCode: 'OM',
  established: 2024,
  ports: ['Sohar', 'Muscat (Sultan Qaboos)'],
  incoterms: ['FOB', 'CFR', 'CIF'],
  themeColour: '#0b6e4f'
};

// Shared wording so 15 pages do not drift apart in tone or claims.
export const COMMON = {
  specDisclaimer:
    'Figures are typical trade specifications for the grade, not a guarantee for any '
    + 'individual lot. Every load is inspected and its actual values are declared on the '
    + 'offer sheet before shipment.',
  samplePolicy:
    'Samples and pre-shipment photographs are available before a container is loaded.',
  paymentNote:
    'Payment terms are agreed per contract. No payment is requested before a written offer '
    + 'with the inspected specification is accepted.'
};

export const PRODUCTS = [
  {
    slug: 'pet-bottle-scrap',
    name: 'PET Bottle Scrap',
    seoTitle: 'PET Bottle Scrap in Oman — Grades & Specs',
    metaDescription:
      'How PET bottle scrap is graded in Oman: baled vs loose, colour sorting, PVC limits, and what to declare before loading a container from Sohar.',
    h1: 'PET Bottle Scrap in Oman: How the Grade Is Defined',
    polymer: 'PET (polyethylene terephthalate), bottle grade',
    intro: [
      'PET bottle scrap is the recovered post-consumer or post-industrial bottle stream, '
      + 'typically baled for transport and sold on to washing lines that convert it into '
      + 'flakes or pellets. The commercial value of a lot is decided by four things: colour '
      + 'mix, whether bottles are baled or loose, how much non-PET material is present, and '
      + 'whether the bottles were drained.',
      'Most disputes on PET bottle lots are not about the polymer itself but about '
      + 'contamination that was never declared. A single PVC bottle in a bale will char and '
      + 'discolour an entire melt, which is why PVC content is the first number a washing '
      + 'line asks for and the last thing a seller wants to talk about. Declaring it up '
      + 'front is what separates a repeat supplier from a one-off shipment.'
    ],
    specs: [
      ['Material', 'Post-consumer / post-industrial PET bottles'],
      ['Form', 'Baled (approx. 200–400 kg per bale) or loose in bulk bags'],
      ['Colour mix', 'Clear, light blue, green, mixed — declared per lot'],
      ['PVC content', 'Must be declared; typically under 200 ppm for washed-grade feed'],
      ['Moisture', 'Declared as received; rises with loose, undrained bottles'],
      ['Label and cap', 'Present unless de-labelled / de-capped is specified'],
      ['Bale density', 'Approx. 250–350 kg/m³ depending on press']
    ],
    applications: [
      'Hot-wash flake lines producing bottle-grade flake',
      'Fibre and filament producers (polyester staple fibre)',
      'Sheet and strapping extrusion where colour is not critical',
      'Recyclers blending down coloured material into dark applications',
      'Export to washing capacity in Asia and the GCC'
    ],
    faqs: [
      ['Why does PVC content matter more than any other contaminant?',
        'PVC degrades at PET processing temperatures and releases hydrogen chloride, which '
        + 'both attacks the machinery and yellows the finished resin. Even a few hundred ppm '
        + 'can put a whole batch outside a food-grade specification, so it is measured, '
        + 'declared and usually capped contractually.'],
      ['Are baled bottles worth less than loose?',
        'Per tonne they carry a small discount, because the buyer pays for baling wire, trapped '
        + 'moisture and de-baling labour. Against that, bales cut freight volume substantially, '
        + 'so per container the total often comes out close.'],
      ['Do bottles need to be drained?',
        'Yes for any serious buyer. Residual liquid adds weight you pay freight on, '
        + 'accelerates mould and odour in storage, and makes the moisture figure meaningless. '
        + 'Undrained bottles are normally priced as a distinct, lower grade.'],
      ['Can you supply a consistent monthly volume?',
        'That is the better question than a one-off price. Omani collection networks generate '
        + 'steady volumes, and a monthly allocation beats a single large lot followed by silence.']
    ]
  },

  {
    slug: 'pet-flakes',
    name: 'Hot Washed PET Flakes',
    seoTitle: 'Hot Washed PET Flakes in Oman — IV Grades',
    metaDescription:
      'Hot washed PET flakes from Oman: intrinsic viscosity, cold vs hot wash, colour sorting, moisture and fines, and which end use each flake grade suits.',
    h1: 'Hot Washed PET Flakes in Oman: Reading the Specification',
    polymer: 'PET flake, hot washed',
    intro: [
      'Flakes are what a bottle becomes after de-baling, sorting, crushing, washing, rinsing '
      + 'and drying. Because the washing step is where most of the cost and most of the '
      + 'quality difference sits, "hot washed" is a meaningful claim rather than marketing: '
      + 'it means a caustic or detergent wash at elevated temperature, which strips glue, '
      + 'soil and most label residue far better than cold water alone.',
      'Two flake lots can look identical in a photograph and behave completely differently '
      + 'in an extruder. The numbers that separate them are intrinsic viscosity, moisture '
      + 'after drying, fines content and colour consistency. A buyer who only asks for '
      + '"clear PET flakes" is buying a photograph.'
    ],
    specs: [
      ['Intrinsic viscosity (IV)', 'Typically 0.70–0.84 dl/g; declared per lot'],
      ['Colour', 'Clear / light blue, or specified colour mix'],
      ['Wash type', 'Hot wash with caustic or detergent, then rinse'],
      ['Moisture after drying', 'Declared; commonly under 1% for dried flake'],
      ['Fines and dust', 'Declared; screened grades carry less'],
      ['PVC content', 'Declared, with a contractual cap where required'],
      ['Flake size', 'Nominal 8–12 mm, subject to the granulator setup']
    ],
    applications: [
      'Direct extrusion into sheet or strapping',
      'Re-pelletising for bottle-to-bottle or food-contact routes',
      'Polyester fibre and non-woven production',
      'Filament and monofilament where IV is controlled',
      'Blending into lower-grade applications to use coloured flake'
    ],
    faqs: [
      ['What does IV actually tell me?',
        'Intrinsic viscosity is a proxy for molecular chain length, and therefore for how '
        + 'much the polymer has already degraded. Higher IV means longer chains and better '
        + 'mechanical strength; a bottle-to-bottle route needs a high, consistent figure, '
        + 'while fibre can tolerate lower. It is measured, not estimated, and it should be '
        + 'on the certificate with the lot.'],
      ['Is hot washed always better than cold washed?',
        'For most end uses, yes — better glue and soil removal and lower odour. The exception '
        + 'is when the extra washing has driven up fines or left the flake wetter than the '
        + 'dryer can handle, in which case a well-run cold wash can outperform a badly run hot '
        + 'wash. Ask for moisture and fines alongside the wash type.'],
      ['How much moisture is acceptable?',
        'It depends entirely on your drying capacity and your process. What matters '
        + 'commercially is that the figure is declared and stable from lot to lot, because a '
        + 'swing in moisture changes your throughput more than a small change in price does.'],
      ['Can food-grade flake be supplied?',
        'Food-contact material requires a documented chain of custody and, in most markets, '
        + 'an approved decontamination process. Where that documentation does not exist, we '
        + 'quote the flake as non-food grade and say so plainly rather than implying otherwise.']
    ]
  },

  {
    slug: 'pet-preform-scrap',
    name: 'PET Preform Scrap',
    seoTitle: 'PET Preform Scrap in Oman — Clear & Coloured',
    metaDescription:
      'PET preform scrap in Oman from bottle-blowing lines: why it is cleaner than post-consumer bottles, how colour and neck size affect value, and how it ships.',
    h1: 'PET Preform Scrap in Oman: The Cleanest PET Stream',
    polymer: 'PET preform, virgin-origin process scrap',
    intro: [
      'A preform is the test-tube-shaped intermediate that a bottle-blowing machine inflates '
      + 'into a finished bottle. Preform scrap arises at the blowing stage — rejected '
      + 'preforms, start-up shots, colour changes and off-spec runs — which makes it '
      + 'unusually clean for a PET stream. It has never held a beverage, carries no label '
      + 'and no glue, and is not exposed to the contamination that post-consumer collection '
      + 'brings.',
      'That cleanliness is the whole commercial argument. Preform scrap typically avoids the '
      + 'washing step entirely and can go straight to grinding, which changes both the price '
      + 'it commands and the buyer profile: rather than washing lines, the natural buyers are '
      + 'compounders and sheet extruders who value a predictable, low-contamination feed.'
    ],
    specs: [
      ['Origin', 'Blow-moulding process scrap, not post-consumer'],
      ['Form', 'Whole preforms, loose or in bulk bags'],
      ['Colour', 'Clear, or single-colour runs; mixed colour declared'],
      ['Contamination', 'Low — no labels, no glue, no beverage residue'],
      ['Neck finish', 'Declared per lot (common: 28 mm, 30/25, 38 mm, 48 mm)'],
      ['Weight range', 'Declared; typically 8–60 g per preform'],
      ['Moisture', 'Low and stable because the material has not been washed']
    ],
    applications: [
      'Direct grinding to flake without a washing step',
      'Sheet extrusion and thermoforming',
      'Strapping and monofilament',
      'Compounding and re-pelletising',
      'Colour-specific runs where a single-colour lot is available'
    ],
    faqs: [
      ['Why is preform scrap usually cleaner than bottle scrap?',
        'Because it never entered the waste stream. It is a factory reject captured before '
        + 'filling, so there is no beverage residue, no label adhesive and no household '
        + 'contamination. It also has a known polymer history, which makes the IV more '
        + 'predictable than a mixed post-consumer bale.'],
      ['Does neck size matter to a buyer?',
        'It matters to anyone who needs to handle or de-cap the material, and it is a useful '
        + 'signal of consistency. A lot of one neck finish suggests a single production line; '
        + 'a mixture suggests collected scrap from several. Both are sellable, but they are '
        + 'different products.'],
      ['Can coloured preforms be used?',
        'Yes, in any application where the final colour is dark or itself coloured. The limit '
        + 'is optical: a coloured preform cannot become clear flake, so coloured lots price '
        + 'below clear and suit a narrower set of buyers.'],
      ['Is grinding included?',
        'Grinding can be arranged depending on volume and destination. Whole preforms travel '
        + 'as-is; flake is quoted separately because the yield loss and the labour sit with '
        + 'whoever grinds.']
    ]
  },

  {
    slug: 'pet-sheet-scrap',
    name: 'PET Sheet Scrap',
    seoTitle: 'PET Sheet Scrap in Oman — APET & CPET',
    metaDescription:
      'PET sheet scrap in Oman: amorphous APET vs crystallised CPET, why sheet differs from bottle scrap, and how thermoform trim is baled and exported.',
    h1: 'PET Sheet Scrap in Oman: APET, CPET and Thermoform Trim',
    polymer: 'PET sheet (APET / RPET), thermoform grade',
    intro: [
      'PET sheet scrap comes from the packaging-conversion side rather than the bottle side: '
      + 'trim from thermoformed trays and lids, rejected sheet, edge trim from roll stock and '
      + 'start-up material from the extruder. It is a flat, relatively uniform material with '
      + 'a known thickness and a known polymer history, which makes it attractive to anyone '
      + 'running a sheet line.',
      'The important distinction is amorphous versus crystallised sheet. APET is clear and '
      + 'amorphous; CPET is crystallised and opaque, usually off-white, and behaves '
      + 'differently in a melt. Mixing the two without declaring it changes the resulting '
      + 'product, so a serious sheet-scrap offer states which one it is, along with thickness '
      + 'and whether the material is printed.'
    ],
    specs: [
      ['Type', 'APET (amorphous, clear) or CPET (crystallised, opaque) — declared'],
      ['Source', 'Thermoform trim, rejected sheet, roll-stock edge trim'],
      ['Thickness', 'Declared per lot, commonly 0.2–1.2 mm'],
      ['Printing', 'Unprinted preferred; printed declared'],
      ['Form', 'Baled or boxed; loose trim on request'],
      ['Contamination', 'Low — process scrap, minimal label or food contact'],
      ['Colour', 'Clear, or opaque white / off-white for CPET']
    ],
    applications: [
      'Re-extrusion into APET sheet for trays and lids',
      'RPET sheet where recycled content is required',
      'Grinding to flake for thermoform feedstock',
      'Blending with bottle flake in sheet applications',
      'Non-food packaging where colour is not critical'
    ],
    faqs: [
      ['What is the practical difference between APET and CPET scrap?',
        'APET is amorphous and clear; CPET has been crystallised and is opaque, typically '
        + 'white or off-white. They melt differently and produce different optical results, '
        + 'so a sheet producer wants to know which they are buying. A mixed, undeclared lot '
        + 'limits you to dark or non-optical end uses.'],
      ['Is printed sheet a problem?',
        'It is a downgrade rather than a rejection. Ink adds contamination that a simple '
        + 'filtration step may not fully remove, so printed trim usually prices below '
        + 'unprinted and is directed to applications where colour does not matter.'],
      ['Can thermoform trim be used for food packaging?',
        'Sheet scrap that never contacted food is a cleaner starting point than '
        + 'post-consumer material, but food-contact status still depends on documented chain '
        + 'of custody and the processor\u2019s own certification. We describe the origin '
        + 'honestly and leave the compliance decision to the converter.'],
      ['How is sheet scrap baled?',
        'Hydraulically, in bales sized for a container. Thin trim compacts well, so sheet '
        + 'bales are dense and freight-efficient compared with loose film, which is one reason '
        + 'sheet scrap travels long distances economically.']
    ]
  },

  {
    slug: 'hdpe-scrap',
    name: 'HDPE Scrap',
    seoTitle: 'HDPE Scrap in Oman — Grades & Specs Table',
    metaDescription:
      'HDPE scrap and HDPE in Oman: blow moulding vs injection grades, density and MFI ranges, drum and crate sources, and the contamination that sets the price.',
    h1: 'HDPE Scrap in Oman: Blow Moulding and Injection Grades',
    polymer: 'HDPE (high-density polyethylene)',
    intro: [
      'HDPE scrap is not one product. A jerrycan, a milk bottle, a crate and a pipe all use '
      + 'different HDPE grades formulated for different processes, and once they become '
      + 'scrap they cannot simply be pooled. The two families that matter commercially are '
      + 'blow-moulding grade, which is tough and has a high molecular weight, and '
      + 'injection grade, which flows more easily and is stiffer.',
      'Sorting by source is therefore the first step in grading, before any washing. Drums '
      + 'and jerrycans give blow-grade material with good wall thickness; crates and caps '
      + 'give injection-grade material that is often already a single colour. Colour '
      + 'consistency, odour from the original contents, and the presence of PP caps or '
      + 'labels are what separate a premium lot from a mixed one.'
    ],
    specs: [
      ['Density', 'Typically 0.94–0.96 g/cm³'],
      ['Melt flow index', 'Declared per lot; varies by source and grade'],
      ['Grade families', 'Blow moulding (drums, jerrycans) / injection (crates, caps)'],
      ['Colour', 'Natural, black, blue, mixed — declared'],
      ['Form', 'Baled, granulated, or whole items in bulk bags'],
      ['Odour', 'Declared; chemical residue is a downgrade'],
      ['Contamination', 'PP caps, labels, metal, sand — declared per lot']
    ],
    applications: [
      'Re-granulation into blow-grade compound',
      'Injection moulding of crates and pallets',
      'Pipe and conduit extrusion',
      'Film and sheet where colour is not critical',
      'Drainage and agricultural products'
    ],
    faqs: [
      ['Why can\u2019t blow grade and injection grade be mixed?',
        'They are formulated for different melt behaviour. Blow grades have high molecular '
        + 'weight and melt strength so a parison holds its shape; injection grades flow '
        + 'readily to fill a mould. Blend them without control and the resulting compound '
        + 'sits between the two, satisfying neither process properly.'],
      ['How much does colour affect the price?',
        'Substantially, because colour determines the end market. Natural and single-colour '
        + 'lots can return to visible applications, while mixed colour is largely confined to '
        + 'black or hidden products. A clean, single-colour lot is a different commodity from '
        + 'a mixed one, even at identical density.'],
      ['What contamination matters most?',
        'In practice: PP caps and closures, paper labels, residual chemical or oil, sand and '
        + 'moisture, and any metal. Metal is the one that damages machinery, so it is checked '
        + 'first. Odour is the one buyers underestimate, and it can make an otherwise good lot '
        + 'unsaleable for packaging use.'],
      ['Is granulated HDPE worth more than baled?',
        'Usually yes, because granulation removes volume and proves the material. The '
        + 'premium has to exceed the cost of granulating, moving and storing flake, which '
        + 'depends on your volume and power cost. For many buyers the decisive factor is '
        + 'simply whether they have granulation capacity at the destination.']
    ]
  },

  {
    slug: 'hdpe100-scrap',
    name: 'HDPE 100 Pipe Scrap',
    seoTitle: 'HDPE 100 Pipe Scrap in Oman — PE100 Guide',
    metaDescription:
      'PE100 pipe scrap in Oman: what the PE100 designation means, MRS and SDR, why pipe grade differs from bottle grade, and how HDPE pipe scrap is prepared.',
    h1: 'HDPE 100 Pipe Scrap in Oman: What PE100 Actually Means',
    polymer: 'PE100 (HDPE pipe grade), MRS 10 MPa',
    intro: [
      '"PE100" is a pressure-rating classification, not a colour or a density. It denotes a '
      + 'polyethylene with a minimum required strength of 10 MPa, which is what allows a pipe '
      + 'to carry pressurised water or gas at a given wall thickness. PE100 replaced PE80 '
      + 'because a stronger material means a thinner wall for the same pressure, which saves '
      + 'raw material on every metre laid.',
      'Pipe scrap is valued because it is a known, high-quality grade: it has a documented '
      + 'origin, it is normally a single polymer with no multi-layer complication, and it has '
      + 'not been exposed to food or chemical contamination. The practical questions are wall '
      + 'thickness, whether the pipe is black with carbon black or coloured for gas and water '
      + 'identification, and how it has been reduced in size for transport.'
    ],
    specs: [
      ['Classification', 'PE100 — minimum required strength 10 MPa'],
      ['Density', 'Typically 0.95–0.96 g/cm³'],
      ['Colour', 'Black (water) or coloured stripes for service identification'],
      ['Form', 'Whole lengths, chopped, or granulated'],
      ['Wall thickness', 'Declared per lot; relates to SDR rating'],
      ['Contamination', 'Low; soil and water residue on buried pipe'],
      ['Carbon black', 'Present in most pipe grades; declared']
    ],
    applications: [
      'Re-granulation into PE100 or PE80 compound',
      'Non-pressure drainage and conduit',
      'Injection moulding of heavy-section parts',
      'Sheet and geomembrane feedstock',
      'Black moulded products where the carbon black is an advantage'
    ],
    faqs: [
      ['Does scrap pipe keep its PE100 rating?',
        'No, and any supplier who says otherwise is overstating it. PE100 is certified for '
        + 'virgin compound with a documented formulation. Recycled pipe material is sold on '
        + 'its measured properties, and a pressure application requires the converter to '
        + 're-certify. We quote the grade honestly as pipe-origin HDPE.'],
      ['What is SDR and why is it on the offer sheet?',
        'Standard dimension ratio is the outside diameter divided by wall thickness, and it '
        + 'describes how the pipe was rated for pressure. It matters for scrap because SDR '
        + 'tells you the wall thickness trend in a lot, which affects granulation cost and '
        + 'the resulting bulk density.'],
      ['Why is carbon black significant?',
        'Most pressure pipe contains around 2–2.5% carbon black for UV resistance. That is '
        + 'useful if you want a black product, and an obstacle if you need a light-coloured '
        + 'one, because carbon black cannot be removed by washing or filtration.'],
      ['How is pipe scrap reduced for shipping?',
        'Either chopped into short lengths or granulated. Whole coils waste container volume '
        + 'badly, so most export pipe scrap is chopped at minimum and often granulated, which '
        + 'raises the price per tonne but cuts freight per tonne of usable material.']
    ]
  },

  {
    slug: 'hdpe-pipes-scrap',
    name: 'HDPE Pipes Scrap',
    seoTitle: 'HDPE Pipes Scrap in Oman — Coils & Lengths',
    metaDescription:
      'HDPE pipe scrap in Oman in coils and straight lengths: handling, cleaning, chopping and granulating options, and what determines yield per container.',
    h1: 'HDPE Pipes Scrap in Oman: Handling and Yield',
    polymer: 'HDPE pipe, pressure and non-pressure',
    intro: [
      'Pipe scrap arrives in two very different shapes that behave differently in logistics. '
      + 'Coiled smaller-diameter pipe nests efficiently but traps soil and water; straight '
      + 'lengths of larger diameter are rigid, awkward to stack and consume container volume '
      + 'alarmingly unless they are cut down. Both are the same polymer and both are '
      + 'sellable, but the handling cost per tonne is not the same.',
      'Yield is where a pipe lot is won or lost. A container filled with whole pipe carries '
      + 'a great deal of air. Chopping to short lengths typically multiplies the usable mass '
      + 'per container several times over, and granulating improves it further still. The '
      + 'decision is arithmetic: does the extra processing cost less than the freight you '
      + 'save?'
    ],
    specs: [
      ['Form', 'Coiled, straight lengths, chopped, or granulated'],
      ['Diameter range', 'Declared per lot'],
      ['Colour', 'Black, or coloured for service identification'],
      ['Condition', 'New offcut, installation offcut, or recovered from service'],
      ['Soil and water', 'Present on recovered pipe; declared'],
      ['Metal fittings', 'Removed before granulation where present'],
      ['Bulk density', 'Rises sharply from whole pipe to chopped to granulated']
    ],
    applications: [
      'Granulation into pipe-grade or drainage compound',
      'Injection moulding of heavy-section items',
      'Drainage, culvert and agricultural products',
      'Conduit and cable-duct manufacture',
      'Blending into black moulded goods'
    ],
    faqs: [
      ['Is installation offcut better than recovered pipe?',
        'Generally yes. Offcut is clean, never buried, and free of soil and groundwater '
        + 'residue, so it needs no cleaning and carries no odour risk. Recovered pipe is '
        + 'usually cheaper per tonne but the cleaning burden and the metal fittings have to '
        + 'be dealt with.'],
      ['Why does chopping matter so much?',
        'Because freight is charged on volume as much as weight. Whole coils and long lengths '
        + 'are mostly air in a container. Chopping to short lengths is a cheap operation that '
        + 'can multiply the tonnes shipped per container, which usually outweighs the '
        + 'processing cost by a wide margin.'],
      ['Do you remove metal fittings?',
        'Fittings, flanges and inserts are removed before granulation. Any metal that reaches '
        + 'a granulator risks damaging the knives, so it is separated first rather than '
        + 'detected afterwards.'],
      ['Can mixed diameters be supplied?',
        'Yes, with the mix declared. A single diameter is easier to granulate and prices '
        + 'better; a mixed lot suits a buyer with flexible processing. Undeclared mixing is '
        + 'what causes disputes.']
    ]
  },

  {
    slug: 'pvc-scrap',
    name: 'PVC Scrap',
    seoTitle: 'PVC Scrap in Oman — Rigid, K-Value & Specs',
    metaDescription:
      'Rigid PVC scrap in Oman: K-value and why it matters, lead stabiliser considerations, contamination limits, and how PVC differs from UPVC profiles.',
    h1: 'PVC Scrap in Oman: Rigid Grades and K-Value',
    polymer: 'PVC (polyvinyl chloride), rigid',
    intro: [
      'PVC is the most specification-sensitive of the common scrap polymers, because it is '
      + 'never used neat. It carries stabilisers, lubricants, fillers and impact modifiers, '
      + 'and the mix varies by application. Two rigid PVC lots can share a colour and a '
      + 'density and still be incompatible, which is why PVC is sold against a K-value and a '
      + 'declared additive story rather than a photograph.',
      'The additive that matters most commercially is the stabiliser. Older rigid PVC was '
      + 'stabilised with lead compounds, and material containing lead is restricted or '
      + 'excluded in many end markets and in any product intended for drinking water or '
      + 'children\u2019s use. Being able to say whether a lot is lead-stabilised, and how you '
      + 'know, is a genuine differentiator for a supplier.'
    ],
    specs: [
      ['Type', 'Rigid PVC (pipe, profile, sheet, fitting)'],
      ['K-value', 'Declared; commonly K67 for pipe and profile'],
      ['Density', 'Typically 1.35–1.45 g/cm³ with fillers'],
      ['Stabiliser', 'Declared (lead, calcium-zinc, tin) where known'],
      ['Colour', 'White, grey, or coloured — declared'],
      ['Form', 'Baled, granulated, or whole items'],
      ['Contamination', 'Metal inserts, rubber seals, and other polymers declared']
    ],
    applications: [
      'Re-granulation into rigid PVC compound',
      'Pipe and conduit extrusion',
      'Profile extrusion where colour matches',
      'Injection moulding of fittings',
      'Non-critical applications where lead status is not restricted'
    ],
    faqs: [
      ['What is K-value and why does it matter?',
        'K-value expresses molecular weight, and in PVC it predicts how the material '
        + 'processes: higher K means higher melt viscosity and better mechanical properties, '
        + 'lower K means easier flow. K67 is the common figure for pipe and profile. Without '
        + 'it you cannot predict how a lot will run on your line.'],
      ['Why does lead stabiliser matter?',
        'Because it can determine whether the material is legally usable. Lead-stabilised PVC '
        + 'is restricted in drinking-water pipe and in many consumer products, and some '
        + 'markets refuse it outright. Asking the question before you buy is cheaper than '
        + 'discovering the answer after the container arrives.'],
      ['Can PVC be mixed with other plastics?',
        'No. Even small amounts of PET or PP in a PVC stream cause processing defects, and '
        + 'PVC in a PET stream is worse still because it releases hydrogen chloride. This is '
        + 'why PVC is handled as a separate, carefully sorted stream throughout collection.'],
      ['Is PVC recyclable repeatedly?',
        'Rigid PVC tolerates several mechanical recycling cycles, though additive depletion '
        + 'and some chain scission accumulate. In practice recyclers re-compound with fresh '
        + 'stabiliser rather than relying on what remains in the scrap.']
    ]
  },

  {
    slug: 'pvc-pipe-scrap',
    name: 'PVC Pipe Scrap',
    seoTitle: 'PVC Pipe Scrap in Oman — Cut Ends & Regrind',
    metaDescription:
      'PVC pipe scrap in Oman from installation offcut and demolition: why cut ends are cleaner, how fittings are removed, and what sets container yield.',
    h1: 'PVC Pipe Scrap in Oman: Cut Ends and Recovered Pipe',
    polymer: 'PVC pipe, rigid (pressure and drainage)',
    intro: [
      'PVC pipe scrap is mostly two things: installation offcut, which is clean factory or '
      + 'site waste that was never in service, and recovered pipe from demolition and '
      + 'replacement work, which is dirty and usually carries fittings, rubber seals and '
      + 'concrete residue. The distinction drives both price and processing route.',
      'Because PVC pipe is heavy and rigid, container yield is dominated by how well it has '
      + 'been reduced. Pipe cut into short lengths packs far better than long lengths, and '
      + 'granulated material beats both. Fittings are the awkward part: the rubber seals and '
      + 'any metal inserts must be separated, and that labour is real, so a lot that is '
      + 'already de-fitted is worth more.'
    ],
    specs: [
      ['Source', 'Installation offcut or recovered / demolition pipe'],
      ['Colour', 'White, grey, or blue for water service — declared'],
      ['K-value', 'Declared where known; commonly K67'],
      ['Form', 'Whole lengths, cut, crushed, or granulated'],
      ['Fittings', 'Removed or declared; rubber seals removed before granulation'],
      ['Soil and concrete', 'Present on recovered pipe; declared'],
      ['Density', 'Approx. 1.4 g/cm³, so weight per container is high']
    ],
    applications: [
      'Granulation into rigid PVC compound',
      'Drainage and sewer pipe extrusion',
      'Conduit manufacture',
      'Fitting injection where colour permits',
      'Non-pressure applications with declared stabiliser status'
    ],
    faqs: [
      ['Why is installation offcut worth more than demolition pipe?',
        'Because it is clean. Offcut has no soil, no concrete, no fittings and no groundwater '
        + 'residue, so it skips cleaning entirely and grinds straight to usable regrind. '
        + 'Demolition pipe can reach the same quality, but only after processing you have to '
        + 'pay for.'],
      ['How are rubber seals handled?',
        'They are removed before granulation. Rubber contaminates PVC regrind and cannot be '
        + 'separated magnetically or by density reliably, so it is pulled out by hand at the '
        + 'sorting stage. It is slow work, which is exactly why a de-fitted lot commands a '
        + 'premium.'],
      ['Is blue water pipe treated differently?',
        'It is declared as such, and some buyers prefer it because the colour usually '
        + 'indicates a potable-water grade and a calcium-zinc or tin stabiliser rather than '
        + 'lead. That preference is about stabiliser chemistry, not the colour itself.'],
      ['Does PVC pipe scrap need washing?',
        'Offcut does not. Recovered pipe normally does, to remove soil and concrete. Washing '
        + 'adds moisture that then has to be dried, so a washed lot should be quoted with its '
        + 'moisture figure rather than as if washing were free.']
    ]
  },

  {
    slug: 'upvc-profile-scrap',
    name: 'UPVC Profile Scrap',
    seoTitle: 'UPVC Profile Scrap in Oman — Window Profiles',
    metaDescription:
      'UPVC window and door profile scrap in Oman: white profile grades, why lead-free matters, reinforcement and gasket removal, and how regrind is priced.',
    h1: 'UPVC Profile Scrap in Oman: Window and Door Profiles',
    polymer: 'UPVC (unplasticised PVC), profile grade',
    intro: [
      'UPVC profile scrap comes from window and door manufacture: saw offcut, rejected '
      + 'frames, and demolition profile from replaced glazing. It is a desirable stream '
      + 'because it is overwhelmingly white, it is a known compound, and it is produced in '
      + 'large and steady volumes wherever there is a construction industry.',
      'The complexity is in the assembly. A finished window frame is not just profile: it '
      + 'contains steel or aluminium reinforcement inside the chambers, rubber or TPE '
      + 'gaskets, and sometimes thermal inserts. All of that must be removed before the '
      + 'profile can be granulated, and how well it was removed is the difference between '
      + 'clean white regrind and a mixed lot that can only become grey or black product.'
    ],
    specs: [
      ['Source', 'Window and door manufacture offcut, rejects, demolition profile'],
      ['Colour', 'Predominantly white; coloured and laminated declared'],
      ['K-value', 'Declared; commonly around K67'],
      ['Stabiliser', 'Calcium-zinc or lead — declared, lead-free preferred'],
      ['Reinforcement', 'Steel or aluminium inserts removed before granulation'],
      ['Gaskets', 'Rubber / TPE removed; declared if any remain'],
      ['Form', 'Whole profile, chopped, or granulated']
    ],
    applications: [
      'Re-granulation into white profile compound',
      'Profile extrusion for non-structural trim',
      'Conduit and skirting extrusion',
      'Injection moulding where white is acceptable',
      'Blending into grey or coloured rigid PVC products'
    ],
    faqs: [
      ['Why is lead-free status so important in window profile?',
        'Because much of the recovered window profile in the world is older material that was '
        + 'stabilised with lead. End markets for white profile are frequently consumer-facing '
        + 'or construction products with restricted substances rules, so a documented '
        + 'lead-free lot reaches a much wider set of buyers than one that cannot prove it.'],
      ['How is steel reinforcement removed?',
        'Mechanically, after the frame is cut or crushed. Magnetic separation catches loose '
        + 'steel but not steel still bonded inside a chamber, so the profile is opened up '
        + 'first. Any steel that survives into a granulator damages knives, so it is a '
        + 'sorting job, not a detection job.'],
      ['Can laminated or coloured profile be sold?',
        'Yes, as a distinct grade. Laminated profile carries a film that cannot be washed '
        + 'off, so it is confined to dark or non-visible applications and prices accordingly. '
        + 'Mixing it into white lots is the fastest way to ruin a white lot\u2019s value.'],
      ['Is demolition profile as good as factory offcut?',
        'Offcut is cleaner and needs no gasket removal beyond what manufacture leaves. '
        + 'Demolition profile needs full disassembly, and the yield loss from gaskets, '
        + 'reinforcement and sealant is significant — typically a meaningful share of the '
        + 'weight you buy.']
    ]
  },

  {
    slug: 'pp-scrap',
    name: 'PP Scrap',
    seoTitle: 'PP Scrap in Oman — Raffia & Copolymer',
    metaDescription:
      'PP scrap in Oman: raffia and woven bag scrap, injection grade, homopolymer vs copolymer, and how filler content changes what a polypropylene lot is worth.',
    h1: 'PP Scrap in Oman: Homopolymer, Copolymer and Raffia',
    polymer: 'PP (polypropylene)',
    intro: [
      'Polypropylene scrap splits along the same lines as the virgin polymer: homopolymer, '
      + 'which is stiffer and more heat-resistant, and copolymer, which is tougher at low '
      + 'temperature because ethylene has been built into the chain. Alongside that sits '
      + 'raffia — woven bags, sacks and big bags — which is a large, reliably available '
      + 'stream that behaves differently again because it is drawn into tape before weaving.',
      'The hidden variable in PP scrap is filler. Many PP products, particularly injection '
      + 'moulded parts and woven bags, contain calcium carbonate or talc. Filler is sold by '
      + 'weight and is not polymer, so a lot with 20% filler is worth meaningfully less per '
      + 'tonne than a neat one — and that difference is invisible until someone measures '
      + 'ash content.'
    ],
    specs: [
      ['Type', 'Homopolymer, copolymer, or raffia / woven'],
      ['Form', 'Baled bags, granulated, or whole moulded parts'],
      ['Colour', 'Natural, white, coloured, mixed — declared'],
      ['Filler', 'Declared where known (calcium carbonate, talc)'],
      ['MFI', 'Declared per lot'],
      ['Contamination', 'Print, tape, PE liner, and moisture declared'],
      ['Odour', 'Declared; food and fertiliser bags vary widely']
    ],
    applications: [
      'Re-granulation into injection compound',
      'Woven bag and sack production',
      'Automotive and industrial moulding',
      'Fibre and non-woven applications',
      'Black moulded goods from mixed colour'
    ],
    faqs: [
      ['How do I know if a PP lot is filled?',
        'Ask for the ash content, or have it measured. Filler such as calcium carbonate '
        + 'leaves a residue on ignition, so ash content reveals in one number what a '
        + 'photograph cannot show. A heavily filled lot at a low headline price is often more '
        + 'expensive per kilogram of actual polymer.'],
      ['Is raffia scrap a good feedstock?',
        'Yes for the right process. Raffia is drawn and oriented, so it has good tensile '
        + 'history, and it is available in large consistent volumes. The drawbacks are print, '
        + 'moisture and the PE liner often found inside woven bags, all of which have to be '
        + 'declared.'],
      ['Homopolymer or copolymer — which is more valuable?',
        'Neither universally; it depends on the buyer\u2019s product. Homopolymer suits '
        + 'stiff, heat-resistant parts, copolymer suits impact-critical parts. What destroys '
        + 'value is an undeclared mixture, because the buyer cannot predict either property.'],
      ['Can printed woven bags be recycled?',
        'They can, with the print declared. Ink adds contamination that may not be fully '
        + 'removed by filtration, so printed raffia is normally directed to visible but '
        + 'non-critical products such as dark bags or construction items.']
    ]
  },

  {
    slug: 'ldpe-film',
    name: 'LDPE Film Scrap',
    seoTitle: 'LDPE Film Scrap in Oman — Stretch & Agri',
    metaDescription:
      'LDPE scrap in Oman: stretch wrap vs agricultural film, moisture and soil content, baling density, and why film is the hardest plastic stream to keep clean.',
    h1: 'LDPE Film Scrap in Oman: Stretch Wrap and Agricultural Film',
    polymer: 'LDPE / LLDPE film',
    intro: [
      'Film is the most difficult common plastic stream to keep clean, and therefore the one '
      + 'where grading discipline pays most. Stretch wrap from pallet wrapping is the '
      + 'premium end: it is a single material, usually clear, and generated in industrial '
      + 'quantities where it can be kept dry and separated. Agricultural film is the other '
      + 'end entirely — greenhouse and silage film, contaminated with soil, moisture and '
      + 'organic residue, often heavily degraded by UV.',
      'The practical consequence is that moisture and soil decide the price, not the '
      + 'polymer. Film has an enormous surface area relative to its weight, so it holds water '
      + 'tenaciously and carries soil that a washing step has to remove. A bale that looks '
      + 'dry can be several percent water by weight.'
    ],
    specs: [
      ['Type', 'Stretch wrap, agricultural / greenhouse film, or mixed'],
      ['Colour', 'Clear, black, white, coloured — declared'],
      ['Moisture', 'Declared; significant on agricultural film'],
      ['Soil and organic', 'Declared; high on silage and field film'],
      ['Form', 'Baled (typically 200–500 kg) or loose'],
      ['UV degradation', 'Declared; field film is usually degraded'],
      ['Contamination', 'Tape, labels, PP strapping, and other film declared']
    ],
    applications: [
      'Re-granulation into film-grade or moulding compound',
      'Refuse bags and carrier bags',
      'Agricultural and construction film',
      'Injection moulding of thick-section products',
      'Blending into black pipe and sheet'
    ],
    faqs: [
      ['Why is moisture such a problem in film?',
        'Because film holds a lot of it, and you pay freight on water. Beyond freight, '
        + 'moisture causes steam bubbles and surface defects during extrusion, and it '
        + 'encourages mould in storage. A film lot is normally priced with its moisture '
        + 'content stated, and measured on a sample rather than assumed.'],
      ['What makes stretch wrap the best film grade?',
        'Origin. Pallet wrap is generated in warehouses, in large quantities, from a single '
        + 'known material, and rarely touches soil or organic waste. That combination of '
        + 'consistency and cleanliness is what a film recycler values above almost anything '
        + 'else.'],
      ['Can agricultural film be recycled economically?',
        'It can, but the economics are tighter. Soil, moisture and UV degradation all reduce '
        + 'yield, and the washing burden is heavy. It usually goes to robust applications '
        + 'such as thick moulded goods rather than back into thin film.'],
      ['Should film be baled or loose?',
        'Baled, almost always. Film is extremely low in bulk density when loose, so a '
        + 'container fills with air. Baling is essential for economical transport, which is '
        + 'why bale density appears on a serious film offer.']
    ]
  },

  {
    slug: 'pc-bottle-scrap',
    name: 'PC Bottle Scrap',
    seoTitle: 'PC Bottle Scrap in Oman — 5-Gallon & Specs',
    metaDescription:
      'PC scrap and PC bottle scrap in Oman: 5-gallon water bottles and infant bottles, why BPA status matters, and how polycarbonate differs from PET.',
    h1: 'PC Bottle Scrap in Oman: Polycarbonate Water Bottles',
    polymer: 'PC (polycarbonate)',
    intro: [
      'Polycarbonate bottle scrap is dominated by large returnable water bottles — the '
      + '19-litre five-gallon type used in offices and homes — along with infant bottles and '
      + 'some industrial containers. PC is chosen for these because it is tough, glass-clear '
      + 'and dimensionally stable, which is also why it holds value well as scrap.',
      'The subject that cannot be avoided with PC is bisphenol A. Polycarbonate is made from '
      + 'BPA, and regulatory status varies by market and by application, with infant products '
      + 'restricted in many jurisdictions. A scrap supplier who understands this will tell you '
      + 'the origin of the lot and let the buyer decide, rather than making a safety claim it '
      + 'cannot substantiate.',
      'Most PC scrap in Oman comes from returnable water-cooler bottles and from office and '
      + 'industrial clearances. If you are sourcing PC scrap in Oman, three facts set the '
      + 'handling cost before any price is discussed: bottle count, colour, and whether caps '
      + 'and handles are still attached.'
    ],
    specs: [
      ['Source', '5-gallon / 19 L water bottles, infant bottles, industrial containers'],
      ['Colour', 'Clear, blue tint, or coloured — declared'],
      ['MFI', 'Declared per lot where measured'],
      ['BPA status', 'Present as a polymer constituent; application rules vary by market'],
      ['Form', 'Whole bottles, crushed, or granulated'],
      ['Contamination', 'Caps, liners, labels, and metal handles declared'],
      ['Odour', 'Declared; water bottles are normally low odour']
    ],
    applications: [
      'Re-granulation into PC compound',
      'Injection moulding of non-food technical parts',
      'Sheet and profile extrusion',
      'Blending into engineering-grade compounds',
      'Applications where toughness matters more than optical clarity'
    ],
    faqs: [
      ['Does PC scrap contain BPA?',
        'Polycarbonate is polymerised from bisphenol A, so BPA is a constituent of the '
        + 'polymer itself rather than an additive that can be washed out. Regulatory '
        + 'treatment depends on the market and the end application, and some jurisdictions '
        + 'restrict BPA in infant products. We state the origin and let the buyer apply the '
        + 'rules that govern their own market.'],
      ['How is PC different from PET to process?',
        'PC needs considerably higher processing temperatures and must be dried thoroughly, '
        + 'because it is sensitive to hydrolysis at melt temperature. It is also tougher and '
        + 'more abrasion-resistant, which is good for the product and harder on granulator '
        + 'knives. A PET line cannot simply be turned up to run PC.'],
      ['Why are 5-gallon bottles such a large share of PC scrap?',
        'Because they are returnable and pooled. Bottles circulate for years, then exit the '
        + 'pool in large, geographically concentrated batches when a depot retires them. That '
        + 'makes a very clean, single-origin stream with low contamination.'],
      ['Can PC bottles be used for food contact after recycling?',
        'That depends on the jurisdiction and on whether a documented decontamination process '
        + 'was used. We do not claim food-contact status for recycled PC; the converter and '
        + 'their certification body decide that.']
    ]
  },

  {
    slug: 'aluminium-scrap',
    name: 'Aluminium Scrap',
    seoTitle: 'Aluminium Scrap in Oman — UBC & Extrusion',
    metaDescription:
      'Aluminium scrap in Oman graded by alloy and form: UBC bales, extrusion 6063, turnings, and how alloy mixing, coatings and moisture affect recovery value.',
    h1: 'Aluminium Scrap in Oman: Grades and Alloy Separation',
    polymer: 'Aluminium (non-ferrous metal)',
    intro: [
      'Aluminium scrap is graded by alloy and by form, because aluminium is almost always '
      + 'recycled into a specified alloy rather than into generic metal. The main commercial '
      + 'families are used beverage cans, extrusion scrap such as window and door sections, '
      + 'and turnings or swarf from machining. Each carries different recovery economics.',
      'Two factors dominate value. The first is alloy mixing: extrusions are typically 6xxx '
      + 'series and cans are a different chemistry, so mixing them produces a melt that suits '
      + 'neither. The second is coatings and attachments — paint, anodising, steel screws, '
      + 'rubber seals and foam — which burn off as dross or have to be removed, each costing '
      + 'recovery yield.'
    ],
    specs: [
      ['Grades', 'UBC (cans), extrusion 6xxx, turnings / swarf, mixed'],
      ['Form', 'Baled, loose, or briquetted'],
      ['Coatings', 'Painted, anodised, or bare — declared'],
      ['Attachments', 'Steel screws, rubber seals, foam — declared'],
      ['Moisture', 'Declared; turnings hold cutting fluid'],
      ['Alloy mixing', 'Declared; single-alloy lots preferred'],
      ['Density', 'Low for loose cans; baling materially improves freight']
    ],
    applications: [
      'Secondary aluminium smelting',
      'Re-melting into extrusion billet',
      'Deoxidation and alloying additions',
      'Foundry feed for castings',
      'Export to secondary smelters'
    ],
    faqs: [
      ['Why does alloy mixing reduce the price?',
        'Because a smelter buying scrap is trying to hit a target composition. Mixing 6xxx '
        + 'extrusion with can sheet forces them to dilute or add expensive virgin metal to '
        + 'correct the melt. A clean single-alloy lot needs no correction, so it is worth '
        + 'more than a mixed lot of the same weight.'],
      ['Are painted or anodised extrusions a problem?',
        'They are a grade, not a rejection. Coatings burn off and contribute to dross, so '
        + 'recovery is lower than for bare metal and the price reflects it. The important '
        + 'thing is that the coating type is declared so the smelter can plan for it.'],
      ['What about steel screws and seals in window scrap?',
        'They are declared, and ideally removed. Steel contaminates the aluminium melt and '
        + 'rubber seals burn to ash, both of which reduce yield. Window scrap that has been '
        + 'dismantled is a materially better product than whole frames.'],
      ['Why are turnings handled separately?',
        'Because they carry cutting fluid and have a very high surface area to volume ratio, '
        + 'which means both moisture and fire risk. Turnings are usually briquetted before '
        + 'shipment to raise density and reduce the fluid content.']
    ]
  },

  {
    slug: 'iron-steel-scrap',
    name: 'Iron & Steel Scrap',
    seoTitle: 'Iron & Steel Scrap in Oman — HMS 1&2',
    metaDescription:
      'Iron and steel scrap in Oman: HMS 1&2, rebar and structural, why thickness and dimensions drive the grade, and how preparation affects the mill price.',
    h1: 'Iron & Steel Scrap in Oman: HMS Grades and Preparation',
    polymer: 'Ferrous (iron and steel)',
    intro: [
      'Ferrous scrap is graded by size, thickness and freedom from contamination, because '
      + 'those physical facts decide how easily a mill can charge it into a furnace. The '
      + 'reference grade in export trade is HMS 1&2 — heavy melting scrap — with HMS 1 the '
      + 'thicker, cleaner fraction and HMS 2 the lighter, longer or more coated material.',
      'Unlike polymers, ferrous scrap is not graded by chemistry but by handling. A mill '
      + 'cares about density in the charge bucket, whether pieces fit the furnace opening, and '
      + 'whether there are hollow sections that trap water or sealed containers that can '
      + 'explode. Preparation — cutting to size, removing attachments, draining hollows — is '
      + 'therefore the whole job, and unprepared scrap is simply a lower grade.'
    ],
    specs: [
      ['Grades', 'HMS 1, HMS 2, HMS 1&2 mix, rebar / structural'],
      ['Thickness', 'Declared per grade; HMS 1 typically 6 mm and above'],
      ['Dimensions', 'Cut to fit the mill\u2019s charge requirement, declared'],
      ['Hollow sections', 'Opened and drained; sealed containers excluded'],
      ['Contamination', 'Concrete, rubber, plastic and non-ferrous declared'],
      ['Form', 'Loose, baled, or sheared'],
      ['Density', 'Improves substantially with shearing or baling']
    ],
    applications: [
      'Electric arc furnace steelmaking',
      'Induction furnace re-melting',
      'Foundry charge',
      'Export to steel mills',
      'Local re-rolling where grade permits'
    ],
    faqs: [
      ['What separates HMS 1 from HMS 2?',
        'Principally thickness and coating. HMS 1 is the heavier, cleaner fraction with '
        + 'little or no galvanising or coating; HMS 2 includes lighter gauge, longer pieces '
        + 'and material with coatings. Mills blend them to hit a charge density and chemistry, '
        + 'which is why HMS 1&2 is traded as a mixture rather than as two separate products.'],
      ['Why must hollow sections be opened?',
        'Because trapped water turns to steam instantly at furnace temperature, and a sealed '
        + 'container is effectively a pressure vessel. Both are genuine safety hazards that '
        + 'also damage equipment, so sealed and undrained material is excluded from a '
        + 'prepared lot rather than graded down.'],
      ['Does cutting to size really change the price?',
        'Yes, and often by more than buyers expect. Oversized pieces cannot be charged and '
        + 'have to be cut at the mill, so the mill either rejects them or discounts the lot. '
        + 'Shearing to a declared size is one of the cheapest ways to raise the value of '
        + 'ferrous scrap.'],
      ['How is non-ferrous contamination dealt with?',
        'It is declared and, where economic, removed. Copper in particular is damaging in '
        + 'steelmaking because it cannot be removed from the melt by any practical means, so '
        + 'motors, cable and copper-bearing assemblies are separated rather than shipped '
        + 'inside a ferrous lot.']
    ]
  }
];

// Internal linking: every page links to a curated set of siblings plus the main site.
// Chosen by material family so a reader following a link stays on a relevant thread.
export const LINK_MAP = {
  'pet-bottle-scrap': ['pet-flakes', 'pet-preform-scrap', 'pet-sheet-scrap', 'hdpe-scrap'],
  'pet-flakes': ['pet-bottle-scrap', 'pet-preform-scrap', 'pet-sheet-scrap', 'pp-scrap'],
  'pet-preform-scrap': ['pet-bottle-scrap', 'pet-flakes', 'pet-sheet-scrap'],
  'pet-sheet-scrap': ['pet-flakes', 'pet-preform-scrap', 'pvc-scrap', 'pp-scrap'],
  'hdpe-scrap': ['hdpe100-scrap', 'hdpe-pipes-scrap', 'pp-scrap', 'ldpe-film'],
  'hdpe100-scrap': ['hdpe-pipes-scrap', 'hdpe-scrap', 'pvc-pipe-scrap'],
  'hdpe-pipes-scrap': ['hdpe100-scrap', 'hdpe-scrap', 'pvc-pipe-scrap'],
  'pvc-scrap': ['pvc-pipe-scrap', 'upvc-profile-scrap', 'hdpe-scrap', 'pet-sheet-scrap'],
  'pvc-pipe-scrap': ['pvc-scrap', 'upvc-profile-scrap', 'hdpe-pipes-scrap'],
  'upvc-profile-scrap': ['pvc-scrap', 'pvc-pipe-scrap', 'aluminium-scrap'],
  'pp-scrap': ['ldpe-film', 'hdpe-scrap', 'pet-flakes'],
  'ldpe-film': ['pp-scrap', 'hdpe-scrap', 'hdpe-pipes-scrap'],
  'pc-bottle-scrap': ['pet-bottle-scrap', 'pet-preform-scrap', 'pp-scrap'],
  'aluminium-scrap': ['iron-steel-scrap', 'upvc-profile-scrap'],
  'iron-steel-scrap': ['aluminium-scrap', 'upvc-profile-scrap', 'hdpe-pipes-scrap']
};
