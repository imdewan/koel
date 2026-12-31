/**
 * Well-known companies, checked by hand. Mail from them gets the gold check mark, once the mail provider has
 * confirmed it came from one of these domains.
 *
 * One company per line: its name, then its domains. A domain belongs here only if the company alone can send
 * mail from it. Newsletter hosts, help desks, form builders and shops that write on behalf of others do not:
 * their customers would get the check mark too. `node scripts/check-known.ts` looks every line up again.
 */
const LIST = `
Google: google.com
YouTube: youtube.com
Apple: apple.com
Microsoft: microsoft.com
Amazon: amazon.com amazon.co.uk amazon.de amazon.in amazon.ca amazon.fr amazon.es amazon.it amazon.co.jp amazon.com.au
Meta: meta.com
Facebook: facebook.com facebookmail.com
Instagram: instagram.com
WhatsApp: whatsapp.com
X: x.com twitter.com
LinkedIn: linkedin.com
NVIDIA: nvidia.com
Samsung: samsung.com
Sony: sony.com
PlayStation: playstation.com
IBM: ibm.com
Oracle: oracle.com
Intel: intel.com
AMD: amd.com
Cisco: cisco.com
Dell: dell.com
HP: hp.com
Lenovo: lenovo.com
Reddit: reddit.com redditmail.com
Pinterest: pinterest.com
TikTok: tiktok.com
Snapchat: snapchat.com
Discord: discord.com
Telegram: telegram.org
Twitch: twitch.tv
Quora: quora.com
Medium: medium.com
Bumble: bumble.com
Hinge: hinge.co
Tinder: gotinder.com tinder.com
Strava: strava.com
Netflix: netflix.com
Spotify: spotify.com
Disney+: disneyplus.com
Hulu: hulu.com
Prime Video: primevideo.com
Steam: steampowered.com
Epic Games: epicgames.com
Nintendo: nintendo.com
Roblox: roblox.com
EA: ea.com
Riot Games: riotgames.com
Ubisoft: ubisoft.com
OpenAI: openai.com
Anthropic: anthropic.com
Perplexity: perplexity.ai
Cursor: cursor.com
Hugging Face: huggingface.co
Mistral AI: mistral.ai
Cohere: cohere.com
xAI: x.ai
ElevenLabs: elevenlabs.io
Midjourney: midjourney.com
Runway: runwayml.com
Scale AI: scale.com
Databricks: databricks.com
Snowflake: snowflake.com
Replit: replit.com
Lovable: lovable.dev
Synthesia: synthesia.io
DeepL: deepl.com
Harvey: harvey.ai
Glean: glean.com
Together AI: together.ai
Groq: groq.com
Cerebras: cerebras.ai
CoreWeave: coreweave.com
Lambda: lambda.ai
GitHub: github.com
GitLab: gitlab.com
Bitbucket: bitbucket.org
npm: npmjs.com
Docker: docker.com
Vercel: vercel.com
Netlify: netlify.com
Cloudflare: cloudflare.com
DigitalOcean: digitalocean.com
Heroku: heroku.com
Railway: railway.com
Render: render.com
Fly.io: fly.io
Supabase: supabase.com supabase.io
Neon: neon.tech
PlanetScale: planetscale.com
MongoDB: mongodb.com
Redis: redis.io
Elastic: elastic.co
Confluent: confluent.io
HashiCorp: hashicorp.com
Sentry: sentry.io
Datadog: datadoghq.com
Grafana Labs: grafana.com
New Relic: newrelic.com
PostHog: posthog.com
Mixpanel: mixpanel.com
Amplitude: amplitude.com
LaunchDarkly: launchdarkly.com
CircleCI: circleci.com
BrowserStack: browserstack.com
Postman: postman.com
JetBrains: jetbrains.com
Hetzner: hetzner.com
OVHcloud: ovh.com ovhcloud.com
Vultr: vultr.com
GoDaddy: godaddy.com
Namecheap: namecheap.com
Porkbun: porkbun.com
Twilio: twilio.com
Snyk: snyk.io
Wiz: wiz.io
CrowdStrike: crowdstrike.com
Palo Alto Networks: paloaltonetworks.com
Okta: okta.com
1Password: 1password.com
Bitwarden: bitwarden.com
LastPass: lastpass.com
Dashlane: dashlane.com
NordVPN: nordvpn.com
Figma: figma.com
Framer: framer.com
Webflow: webflow.com
Canva: canva.com
Adobe: adobe.com
Miro: miro.com
Notion: notion.com notion.so
Slack: slack.com
Zoom: zoom.us
Dropbox: dropbox.com
Box: box.com
Atlassian: atlassian.com
Trello: trello.com
Asana: asana.com
monday.com: monday.com
ClickUp: clickup.com
Linear: linear.app
Loom: loom.com
Grammarly: grammarly.com
Evernote: evernote.com
Todoist: todoist.com
Retool: retool.com
Zapier: zapier.com
Rippling: rippling.com
Deel: deel.com
Gusto: gusto.com
Remote: remote.com
Personio: personio.com
Workday: workday.com
SAP: sap.com
ServiceNow: servicenow.com
Celonis: celonis.com
Palantir: palantir.com
SpaceX: spacex.com
Starlink: starlink.com
Tesla: tesla.com
Rivian: rivian.com
Waymo: waymo.com
Anduril: anduril.com
Flexport: flexport.com
Samsara: samsara.com
Stripe: stripe.com
PayPal: paypal.com
Venmo: venmo.com
Cash App: cash.app
Square: squareup.com
Klarna: klarna.com
Affirm: affirm.com
Afterpay: afterpay.com
Adyen: adyen.com
Checkout.com: checkout.com
Mollie: mollie.com
SumUp: sumup.com
Wise: wise.com
Revolut: revolut.com
Monzo: monzo.com
Starling Bank: starlingbank.com
N26: n26.com
Trade Republic: traderepublic.com
Qonto: qonto.com
Nubank: nubank.com.br
Chime: chime.com
SoFi: sofi.com
Brex: brex.com
Ramp: ramp.com
Mercury: mercury.com
Plaid: plaid.com
Carta: carta.com
Robinhood: robinhood.com
eToro: etoro.com
Wealthsimple: wealthsimple.com
Betterment: betterment.com
Airwallex: airwallex.com
Payoneer: payoneer.com
Remitly: remitly.com
Coinbase: coinbase.com
Binance: binance.com
Kraken: kraken.com
Gemini: gemini.com
Crypto.com: crypto.com
OKX: okx.com
Ledger: ledger.com
OpenSea: opensea.io
Ripple: ripple.com
Chase: chase.com
Bank of America: bankofamerica.com
Wells Fargo: wellsfargo.com
Citi: citi.com
Capital One: capitalone.com
American Express: americanexpress.com
Discover: discover.com
Goldman Sachs: gs.com
Morgan Stanley: morganstanley.com
Fidelity: fidelity.com
Charles Schwab: schwab.com
Vanguard: vanguard.com
Visa: visa.com
Mastercard: mastercard.com
HSBC: hsbc.com
Barclays: barclays.co.uk
Santander: santander.com
ING: ing.com
BBVA: bbva.com
HDFC Bank: hdfcbank.bank.in hdfcbank.com hdfcbank.net
ICICI Bank: icicibank.com
Axis Bank: axisbank.com
Kotak: kotak.com
Razorpay: razorpay.com
PhonePe: phonepe.com
Paytm: paytm.com
Groww: groww.in
Zerodha: zerodha.com
CRED: cred.club
Pine Labs: pinelabs.com
Flipkart: flipkart.com
Myntra: myntra.com
Meesho: meesho.com
Nykaa: nykaa.com
Lenskart: lenskart.com
Swiggy: swiggy.in
Zomato: zomato.com
Ola: olacabs.com
Urban Company: urbancompany.com
Delhivery: delhivery.com
Dream11: dream11.com
bKash: bkash.com
Pathao: pathao.com
eBay: ebay.com ebay.co.uk ebay.de
Etsy: etsy.com
Walmart: walmart.com
Target: target.com
Best Buy: bestbuy.com
Costco: costco.com
Home Depot: homedepot.com
IKEA: ikea.com
Nike: nike.com
Adidas: adidas.com
Zara: zara.com
H&M: hm.com
Uniqlo: uniqlo.com
Shein: shein.com
Temu: temu.com
AliExpress: aliexpress.com
Alibaba: alibaba.com
Zalando: zalando.com zalando.de
ASOS: asos.com
Wayfair: wayfair.com
Vinted: vinted.com
Back Market: backmarket.com
StockX: stockx.com
Mercado Libre: mercadolibre.com
Shopee: shopee.sg
Lazada: lazada.com
Coupang: coupang.com
Rakuten: rakuten.com
Mercari: mercari.com
Noon: noon.com
Airbnb: airbnb.com
Booking.com: booking.com
Expedia: expedia.com
Agoda: agoda.com
Trip.com: trip.com
Tripadvisor: tripadvisor.com
Hotels.com: hotels.com
Marriott: marriott.com
Hilton: hilton.com
Uber: uber.com
Lyft: lyft.com
Bolt: bolt.eu
Grab: grab.com
Gojek: gojek.com
Careem: careem.com
BlaBlaCar: blablacar.com
DoorDash: doordash.com
Instacart: instacart.com
Deliveroo: deliveroo.co.uk
Just Eat: just-eat.co.uk
Glovo: glovoapp.com
Wolt: wolt.com
Rappi: rappi.com
Starbucks: starbucks.com
McDonald's: mcdonalds.com
Delta: delta.com
United: united.com
American Airlines: aa.com
Southwest: southwest.com
Emirates: emirates.com
Qatar Airways: qatarairways.com
Lufthansa: lufthansa.com
British Airways: britishairways.com ba.com
Air France: airfrance.com
Singapore Airlines: singaporeair.com
Ryanair: ryanair.com
easyJet: easyjet.com
IndiGo: goindigo.in
FedEx: fedex.com
UPS: ups.com
USPS: usps.com
DHL: dhl.com
Duolingo: duolingo.com
Coursera: coursera.org
Udemy: udemy.com
Khan Academy: khanacademy.org
edX: edx.org
Wikipedia: wikipedia.org wikimedia.org
Mozilla: mozilla.org mozilla.com
The New York Times: nytimes.com
The Economist: economist.com
Bloomberg: bloomberg.com
Peloton: onepeloton.com
Oura: ouraring.com
Whoop: whoop.com
Calm: calm.com
Headspace: headspace.com
Doctolib: doctolib.fr doctolib.de
Oscar Health: hioscar.com
Lemonade: lemonade.com
Flutterwave: flutterwave.com
Paystack: paystack.com
Verizon: verizon.com
AT&T: att.com
T-Mobile: t-mobile.com
Vodafone: vodafone.com
Fiverr: fiverr.com
Upwork: upwork.com
Indeed: indeed.com
Glassdoor: glassdoor.com
`;

/** The first domain is the one the logo is looked up by. */
export type Company = { name: string; domains: string[] };
export const COMPANIES: Company[] = LIST.trim().split("\n").map((l) => {
  const at = l.indexOf(": ");
  return { name: l.slice(0, at), domains: l.slice(at + 2).split(" ") };
});
const byDomain = new Map(COMPANIES.flatMap((c) => c.domains.map((d) => [d, c] as const)));

/** The company behind a domain. Mail often comes from a part of it, such as mail.instagram.com. */
export function companyOf(domain: string): Company | undefined {
  const parts = domain.toLowerCase().split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const c = byDomain.get(parts.slice(i).join("."));
    if (c) return c;
  }
  return undefined;
}
