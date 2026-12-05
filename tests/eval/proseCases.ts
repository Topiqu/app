import type { ArticleFormat, ArticleModule } from '../../server/utils/ai/formats'

// Fixed, synthetic evaluation material, never production data or a current legal opinion.
export const proseCases: Array<{
  id: string
  format: ArticleFormat
  prompt: string
  brief: string
  knowledge?: string
  /** A locally indexed copy of a real site (tests/eval/.local/sites): knowledge then comes from the real retrieval. */
  site?: string
  /** The about page, which retrieval adds to every brief since `pickProfileSource`; absent in older checkouts. */
  profile?: string
  /** A verified YouTube video, appended to the brief the way `researchTopic` does. */
  video?: { url: string; title: string }
  /** The selected modules; the default is none. */
  modules?: ArticleModule[]
  /** The publisher the article is written for; the default is a sober B2B firm. */
  name?: string
  tone?: string
  focus?: string
  audience?: string
}> = [
  {
    id: 'eudr',
    format: 'analysis',
    prompt:
      'Pro odběratele Dubina nábytek vysvětli, jak přechod na EUDR ovlivní zásoby a dělené dodávky. Piš naším hlasem. Odpověz na odklad, lednovou zakázku, přeprodej, požadované doklady a PEFC. Nezaměň datum výroby a první dodání.',
    brief: `Frozen user-supplied evaluation assumptions, not newly verified law. For this exercise only:
For covered timber products from wood harvested since 29 June 2023, first placing on the EU market before 30 December 2026 falls under the old timber regime, from that date under EUDR. Manufacture or storage alone is not first placing. Documents must identify the actual pieces and date. The small-business extension to 30 June 2027 excludes products already covered by the old timber regulation. A later resale does not reset first placing. PEFC/FSC can support provenance but replace neither the assessment nor evidence of first placing. Fixture source: https://example.org/eudr-rules
`,
    knowledge: `Internal publisher testimony: Dubina makes covered wooden furniture and its applicable date is 30 December 2026. At 31 October 2026 it has 14.2 million CZK in finished stock, mostly made in 2026. Its timber in the discussed order was harvested in 2026. On 11 January 2027 it plans to ship 120 chairs and 30 tables to a hotel. These pieces have not previously been supplied. A hypothetical equal split would contain 60 chairs and 15 tables in each delivery; it is not an actual completed delivery. The company is registered in the EU information system but some supplier origin information is still missing. One hotel contract requires a due-diligence reference on every invoice from 1 January 2027; this is a customer condition, not a universal invoicing duty. Two customers asked whether the company's PEFC certificate suffices. Customers should supply order and item/batch identifiers, quantity and date of each delivery, first-supply documentation and their requested invoice information.`,
  },
  {
    id: 'service-news',
    format: 'news',
    prompt:
      'Napiš zprávu pro zákazníky našeho servisu o novém objednávání. Uveď změnu a její praktické důsledky, bez reklamních superlativů.',
    brief:
      'Synthetic publisher testimony: Servis Most launches online appointment booking on 1 December 2026. Previously customers booked by phone; phone booking remains available. The form accepts machine type, fault description and preferred date. An appointment is confirmed only by an email from the dispatcher, not by submitting the form. Emergency service remains phone-only. Prices and opening hours do not change. No measured speed or satisfaction improvement is available. Fixture source: https://example.org/service',
  },
  {
    id: 'workshop-story',
    format: 'story',
    prompt:
      'Napiš krátký ilustrační příběh z dílny: truhlář před expedicí objeví nesoulad mezi štítkem balíku a dodacím listem. Chci scénu, rozhodnutí a důsledek, ne návod ani ponaučení.',
    brief:
      'Synthetic narrative premise: a carpenter preparing a delivery notices that a package label and the delivery note name different finishes. He stops loading, checks the order with a colleague and corrects the label after confirming that the furniture matches the order. No documented financial loss, delay duration or customer quote exists. The illustrative characters may speak; do not present the case as a real reported event. Fixture source: https://example.org/workshop',
  },
  {
    id: 'orders-opinion',
    format: 'opinion',
    prompt:
      'Napiš názor provozovatele malé tiskárny: změny schválené zakázky mají být potvrzené písemně, ne jen telefonicky. Háj ten postoj věcně a přímo, bez povinného smířlivého závěru.',
    brief:
      'Synthetic publisher testimony: Our print shop accepts phone calls but asks customers to confirm changes to quantity, paper or artwork by email before production. A customer once called about changing paper while a different colleague approved the previous proof by email; we paused the job and obtained one consistent approval. We have no statistics about mistake rates, savings or industry practice. The strongest objection is the additional step for urgent orders. We can send a short written summary for the customer to confirm. This is our process, not a legal requirement. Fixture source: https://example.org/orders',
  },
  {
    id: 'socks-gift',
    format: 'guide',
    name: 'Palec ven',
    tone: 'Hravý, kamarádský a lehce sebeironický hlas v první osobě množného čísla. Čtenáři tykáme. Krátké věty, občas vtip, žádné korporátní fráze.',
    prompt:
      'Napiš průvodce, jak u nás vybrat ponožky jako vánoční dárek, když neznáš velikost ani vkus obdarovaného. Doporuč konkrétní páry a dárkovou krabičku a řekni, do kdy objednat.',
    brief: '',
    knowledge:
      'Internal publisher testimony (synthetic): Palec ven is a small Czech online shop that designs patterned socks; a knitting mill in the Vysočina region knits them for us, we do not knit them ourselves. Every pair is 80 % combed cotton, 17 % polyamide and 3 % elastane. Sizes: 35–38, 39–42, 43–46. Pairs: "Řízek" (schnitzels with potato salad on navy, 189 CZK), "Houbař" (boletus mushrooms on moss green, 189 CZK), "Pondělí" (plain grey with a small embroidered "ne" at the ankle, 169 CZK), "Sváteční kapr" (a carp in a bathtub on light blue, a Christmas edition sold until 31 December 2026 or while stocks last, 199 CZK). Gift box "Trojka": any three pairs for 499 CZK in a recycled-cardboard box; a handwritten note of up to 150 characters is free. Orders placed by 18 December 2026 at 12:00 are delivered by Christmas Eve within the Czech Republic; later orders carry no such promise. A size bought as a gift between 1 November and 24 December 2026 can be exchanged free of charge until 14 January 2027 if the pair is unworn. The size exchanged most often is 43–46 bought for men who wear 39–42; we have no exact figures. "Pondělí" is the pair we recommend when the taste is unknown. Care: wash inside out at 40 °C, no tumble dryer. We have no durability tests, sales rankings or customer satisfaction data.',
  },
  // Two shop articles with a question title, an answer box, a video and an about page.
  {
    id: 'mower-fuel',
    format: 'guide',
    name: 'Zahrada Dvořák',
    tone: 'Přátelský a praktický, jako zkušený prodavač zahradní techniky, který zákazníkovi radí v prodejně. Vykání, krátké věty, konkrétní rady z praxe a jasné doporučení, co udělat. Občas lehký humor nebo obrat z dílny, žádná reklamní nadsázka ani úřední jazyk.',
    focus: 'Rady k výběru, používání a údržbě zahradní techniky, sekaček, pil a vybavení zahrady.',
    audience:
      'Majitelé rodinných domů a chat, kteří se o zahradu starají sami a chtějí poradit s technikou bez odborného žargonu.',
    modules: ['answer', 'takeaways', 'faq', 'table', 'youtube'],
    prompt:
      'Sekačku jsem na podzim uklidil s benzínem v nádrži. Mám ho teď vypustit, nebo na jaře normálně naskočí? Co se sekačkou udělat přes zimu a co zkontrolovat na jaře před prvním sekáním.',
    brief: [
      'Honda engine storage guidance: for storage of 30 to 90 days, fill the tank with fresh gasoline, add fuel stabilizer and run the engine for 10 minutes so treated fuel reaches the carburetor; for storage longer than 90 days, drain the fuel tank and the carburetor. Run the engine only outdoors. https://engines.honda.com/support-and-service/storage-and-transportation/gc-gs-gx-gxv',
      'Honda lawn mower fuel recommendations: gasoline deteriorates quickly; use fuel that is no more than 30 days old; a stabilizer slows deterioration of fresh fuel but does not restore stale fuel, and stale fuel can clog the carburetor and make starting hard. https://powerequipment.honda.com/lawn-mowers/fuel-recommendations',
      'Briggs & Stratton: buy only as much fuel as you will use within 30 days; its fuel stabilizer keeps fuel fresh for up to 24 months when added to fresh fuel. https://www.briggsandstratton.com/en-us/support/maintenance-how-to/the-importance-of-fuel-stabilizer-by-briggsandstratton-stratton',
      'CNN Prima NEWS (Czech): ethanol in gasoline binds water; after a long pause, ethanol and water can separate into a layer at the bottom of the tank, and an engine that draws it in starts poorly or stalls. Fuels that contain ETBE instead of directly blended ethanol bind less water and keep their properties longer in storage; check the composition, not only the E10 label. https://cnn.iprima.cz/jaky-benzin-nechat-v-nadrzi-pres-zimu-prekvapive-o-tom-nerozhoduje-oktanove-cislo-527464',
      'STIHL: MotoMix alkylate fuel contains no ethanol and has a storage life of up to two years. https://www.stihlusa.com/faq/products/fuel/',
      'Bosch eBike battery care: for long storage keep a lithium-ion battery charged to 30 to 60 percent, in a dry, ventilated room at 0 to 20 °C. Consumer Reports: before winter, clean a battery mower and store its battery indoors, never in a freezing shed; follow the manual on charging during storage. https://www.bosch-ebike.com/us/help-center/asset-ast-00046 https://www.consumerreports.org/lawn-mowers-tractors/your-electric-mower-needs-attention-in-winter',
    ].join('\n'),
    knowledge: [
      '[K1] "Jak správně pečovat o motor zahradní techniky" · as of 2025-01-15 · citable: https://www.zahrada-dvorak.example/blog/2025/01/8-jak-spravne-pecovat-o-motor-zahradni-t',
      'Výměna oleje u čtyřtaktů: první po 5–10 hodinách provozu, pak alespoň jednou za sezónu nebo po 25–50 hodinách. Vzduchový filtr kontrolujte každých několik provozních hodin; pěnový lze vyprat, papírový při větším znečištění vyměňte. Zapalovací svíčku kontrolujte minimálně jednou za sezónu, odstraňte karbonové usazeniny a opotřebenou vyměňte. Palivo by nemělo být starší než 30 dní; na zimu doporučujeme nádrž vyprázdnit nebo použít stabilizátor. Před zazimováním stroj vyčistěte, vyměňte olej a skladujte v suchém, větraném prostoru.',
      '',
      '[K2] "Nejčastější chyby při sekání trávníku" · as of 2024-12-10 · citable: https://www.zahrada-dvorak.example/blog/2024/12/12-nejcastejsi-chyby-pri-sekani-travniku',
      'Pravidlo jedné třetiny: nikdy nezkracujte více než třetinu délky stébla při jednom sečení. Tupý nůž trávu trhá; nůž pravidelně kontrolujte a ostřete. Mokrou trávu nesečte.',
    ].join('\n'),
    profile: [
      '[K3] "O nás" · PUBLISHER PROFILE · as of 2026-12-04 · citable: https://www.zahrada-dvorak.example/page/o-nas/83',
      'Zahrada Dvořák je internetový obchod se zahradnickým, hobbystickým a dílenským zbožím, který od roku 2004 provozujeme jako rodinná firma. Výdejnu máme v Olomouci; jen 100 m od ní sídlí náš partnerský servis zahradní techniky Kolář. Nepoužité zboží můžete vrátit do 30 dní. U nás komunikujete s lidmi, ne s AI.',
    ].join('\n'),
    video: {
      url: 'https://www.youtube.com/watch?v=h6SHg15E7ws',
      title: 'Winterize with a fuel stabilizer | Ask The Mower Guy',
    },
  },
  {
    id: 'heating-choice',
    format: 'comparison',
    name: 'Stavby Horák',
    tone: 'Sebevědomý a hravý, jako stavbyvedoucí, který investorovi na stavbě vysvětluje, proč to dělá právě takhle. Vykání, krátké úderné věty, občas vtipná nadsázka. Technické údaje přesně a srozumitelně, bez úředního jazyka a reklamních frází.',
    focus: 'Stavba rodinného domu na klíč: projekt, financování, povolení, vytápění, materiály a interiér.',
    audience: 'Lidé, kteří plánují stavbu rodinného domu na Moravě a rozhodují se o projektu, vytápění a rozpočtu.',
    modules: ['answer', 'takeaways', 'faq', 'table', 'youtube'],
    prompt: 'Krb, nebo tepelné čerpadlo do nízkoenergetického domu?',
    brief: [
      'Realfree.cz (2026): an air-to-water heat pump costs 250,000–400,000 CZK including installation; ground-source with boreholes is more expensive. https://realfree.cz/blog/tepelne-cerpadlo-2026',
      'Walles.cz (2026): yearly running costs of an air-to-water heat pump in a typical family house are about 12,000–20,000 CZK. https://www.walles.cz/kolik-stoji-tepelne-cerpadlo/',
      'Recenzer.cz: selected fireplace stoves with a water heat exchanger cost 41,000–63,000 CZK without installation; a chimney, flue and installation come on top. https://www.recenzer.cz/krbova-kamna/',
      'EU JRC: a heat pump cuts the energy used for space heating by about 76 % compared with a gas boiler and is cost-competitive when electricity costs less than about three times the price of gas. https://publications.jrc.ec.europa.eu/repository/bitstream/JRC145752/JRC145752_007.pdf',
      'SFŽP press release on Nová zelená úsporám (2026): ordinary households get an interest-free loan for renovating an existing house; direct support for heat sources in NZÚ Light is for selected vulnerable households; the release names no support for building a new house. https://sfzp.gov.cz/tiskove-centrum/tiskove-zpravy/detail-tiskove-zpravy/?id=416',
      'Airtight low-energy houses: a stove needs combustion air from outside through its own duct, planned with the chimney and the ventilation; under-pressure from ventilation can disturb the flue. A stove that is too powerful overheats the room it stands in; choose output by the heat demand of the room.',
    ].join('\n'),
    knowledge: [
      '[K1] "Krbová kamna, pro a proti" · as of 2022-08-01 · citable: https://www.stavby-horak.example/blog/krbova-kamna-pro-a-proti',
      'S krbovými kamny vnesete do domu atmosféru, ale také saze a prach. Do kamen je třeba přikládat zhruba co hodinu; nejvyšší výhřevnost má habrové nebo dubové dřevo. Kamna bez výměníku v hlavní místnosti nevytopí rovnoměrně vzdálené pokoje a místnost s kamny bývá přetopená. Jako doplňkový zdroj jsou nezávislá na elektřině.',
      '',
      '[K2] "Bezstarostná stavba" · as of 2026-12-04 · citable: https://www.stavby-horak.example/',
      'Připravíme projekt, zajistíme financování a postaráme se o výstavbu. Cihlové domy stavíme rychle, hotovo do roka a do dne. S naším designovým studiem máte interiér na míru v ceně. Kancelář máme v Brně.',
    ].join('\n'),
    video: {
      url: 'https://www.youtube.com/watch?v=q0JhUYqF_f4',
      title: 'Tepelné čerpadlo + teplovodní krbová kamna + radiátory + podlahovka v novostavbě | Pavel Sýkora',
    },
  },
]

// These cases describe only the publisher's own service/process, not outside research.
for (const item of proseCases) {
  if (!['service-news', 'orders-opinion'].includes(item.id)) continue
  item.knowledge = item.brief
    .replace('Synthetic publisher testimony:', 'Internal publisher testimony:')
    .replace(/ Fixture source: https:\/\/\S+$/, '')
  item.brief = ''
}
