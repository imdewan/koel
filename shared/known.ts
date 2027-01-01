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
Citi: citi.com citibank.com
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
HSBC: hsbc.com hsbc.com.hk hsbc.bank.in hsbc.co.in hsbc.co.uk
Barclays: barclays.co.uk
Santander: santander.com santander.com.mx santander.co.uk bancosantander.es santander.com.br
ING: ing.com ing.nl ing.de
BBVA: bbva.com
HDFC Bank: hdfcbank.bank.in hdfcbank.com hdfcbank.net hdfc.bank.in
ICICI Bank: icicibank.com icici.bank.in
Axis Bank: axisbank.com axis.bank.in
Kotak: kotak.com kotak.bank.in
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
Swiggy: swiggy.in swiggy.com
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
Mercado Libre: mercadolibre.com mercadolivre.com mercadolivre.com.br mercadolibre.com.ar mercadolibre.com.mx
Shopee: shopee.sg shopee.com shopee.ph shopee.co.id shopee.com.my shopee.vn shopee.co.th shopee.tw shopee.com.br
Lazada: lazada.com lazada.sg lazada.com.my lazada.com.ph lazada.co.th lazada.vn lazada.co.id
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
Airtel: airtel.in airtel.com
Jio: jio.com
Vi: myvi.in
Tata Play: tataplay.com
Tata Neu: tataneu.com tatadigital.com
TCS: tcs.com
Tata Motors: tatamotors.com
Infosys: infosys.com
Wipro: wipro.com
HCLTech: hcltech.com
Tech Mahindra: techmahindra.com
Mahindra: mahindra.com
Hero MotoCorp: heromotocorp.com
Ather Energy: atherenergy.com
Ola Electric: olaelectric.com
Reliance: ril.com
Reliance Digital: reliancedigital.in
JioMart: jiomart.com
AJIO: ajio.com
BigBasket: bigbasket.com
Blinkit: blinkit.com
Zepto: zeptonow.com
Tata CLiQ: tatacliq.com
Croma: croma.com
Titan: titan.co.in
Tanishq: tanishq.co.in
boAt: boat-lifestyle.com
Mamaearth: mamaearth.in
FirstCry: firstcry.com
Pepperfry: pepperfry.com
Snapdeal: snapdeal.com
Justdial: justdial.com
CarDekho: cardekho.com
Cars24: cars24.com
Spinny: spinny.com
OYO: oyorooms.com
MakeMyTrip: makemytrip.com
Goibibo: goibibo.com
Yatra: yatra.com
Cleartrip: cleartrip.com
EaseMyTrip: easemytrip.com
ixigo: ixigo.com
redBus: redbus.in
Rapido: rapido.bike
Porter: porter.in
BookMyShow: bookmyshow.com
District: district.in
IRCTC: irctc.co.in
Air India: airindia.com airindia.in
SpiceJet: spicejet.com
Akasa Air: akasaair.com
State Bank of India: sbi.co.in sbi.bank.in
SBI Card: sbicard.com
Punjab National Bank: pnb.co.in pnb.bank.in
Bank of Baroda: bankofbaroda.com bankofbaroda.bank.in
Canara Bank: canarabank.com canarabank.bank.in
Union Bank of India: unionbankofindia.bank.in
IndusInd Bank: indusind.com indusind.bank.in
IDFC First Bank: idfcfirstbank.com idfcfirst.bank.in
Yes Bank: yesbank.in yes.bank.in
RBL Bank: rblbank.com rbl.bank.in
Federal Bank: federalbank.co.in federal.bank.in
AU Small Finance Bank: aubank.in au.bank.in
Bajaj Finserv: bajajfinserv.in
LIC: licindia.in
Policybazaar: policybazaar.com
Paisabazaar: paisabazaar.com
ACKO: acko.com
Digit Insurance: godigit.com
Angel One: angelone.in
Upstox: upstox.com
INDmoney: indmoney.com
Jupiter: jupiter.money
Fi: fi.money
slice: sliceit.com
MobiKwik: mobikwik.com
BharatPe: bharatpe.com
Cashfree Payments: cashfree.com
Juspay: juspay.io
CoinDCX: coindcx.com
CoinSwitch: coinswitch.co
Zoho: zohocorp.com
Freshworks: freshworks.com
InMobi: inmobi.com
ShareChat: sharechat.com
Physics Wallah: pw.live
Unacademy: unacademy.com
upGrad: upgrad.com
Vedantu: vedantu.com
Scaler: scaler.com
Shaadi.com: shaadi.com
Practo: practo.com
Apollo 24|7: apollo247.com
PharmEasy: pharmeasy.in
Tata 1mg: 1mg.com
Netmeds: netmeds.com
Cult.fit: cult.fit curefit.com
JioHotstar: hotstar.com
SonyLIV: sonyliv.com
ZEE5: zee5.com
JioSaavn: jiosaavn.com
Blue Dart: bluedart.com
DTDC: dtdc.com
Shiprocket: shiprocket.in shiprocket.com
Domino's: dominos.com dominos.co.in
foodpanda: foodpanda.com foodpanda.sg foodpanda.pk foodpanda.com.bd foodpanda.my foodpanda.ph foodpanda.hk foodpanda.com.tw foodpanda.com.kh foodpanda.com.mm foodpanda.la
foodora: foodora.com foodora.se
Delivery Hero: deliveryhero.com
talabat: talabat.com
Tokopedia: tokopedia.com
Bukalapak: bukalapak.com
Blibli: blibli.com
Traveloka: traveloka.com
tiket.com: tiket.com
DANA: dana.id
OVO: ovo.id
GCash: gcash.com
Maya: maya.ph
Touch 'n Go eWallet: tngdigital.com.my
Carousell: carousell.com
ZALORA: zalora.com
Klook: klook.com
Koel: koel.email
DBS: dbs.com dbs.bank.in
OCBC: ocbc.com ocbc.com.sg
UOB: uobgroup.com
Maybank: maybank.com maybank2u.com.my
CIMB: cimb.com
BCA: bca.co.id klikbca.com
Bank Mandiri: bankmandiri.co.id
Singtel: singtel.com
StarHub: starhub.com
Globe: globe.com.ph
AirAsia: airasia.com
Scoot: flyscoot.com
Cebu Pacific: cebupacificair.com
Philippine Airlines: philippineairlines.com
Garuda Indonesia: garuda-indonesia.com
Vietjet: vietjetair.com
Vietnam Airlines: vietnamairlines.com
Thai Airways: thaiairways.com
Malaysia Airlines: malaysiaairlines.com
VNG: vng.com.vn
MoMo: momo.vn
VinFast: vinfastauto.com
Garena: garena.com
Nagad: nagad.com.bd
Daraz: daraz.com daraz.com.bd daraz.pk daraz.lk daraz.com.np
Grameenphone: grameenphone.com
Robi: robi.com.bd
Banglalink: banglalink.net
BRAC Bank: bracbank.com
Shohoz: shohoz.com
10 Minute School: 10minuteschool.com
easypaisa: easypaisa.com.pk
Jazz: jazz.com.pk
SadaPay: sadapay.pk
NayaPay: nayapay.com
Dialog: dialog.lk
PickMe: pickme.lk
Khalti: khalti.com
inDrive: indrive.com
Yango: yango.com
Etihad: etihad.com etihad.ae
flydubai: flydubai.com
Saudia: saudia.com
Emirates NBD: emiratesnbd.com
Tabby: tabby.ai
Tamara: tamara.co
HungerStation: hungerstation.com
Namshi: namshi.com
Jumia: jumia.com
Safaricom: safaricom.co.ke
MTN: mtn.com
Moniepoint: moniepoint.com
Chipper Cash: chippercash.com
Takealot: takealot.com
iFood: ifood.com.br
PicPay: picpay.com
Magalu: magazineluiza.com.br
Mercado Pago: mercadopago.com mercadopago.com.br
Itaú: itau.com.br
LATAM Airlines: latam.com
Kakao: kakaocorp.com
LINE: linecorp.com
NAVER: navercorp.com
Toss: toss.im
PayPay: paypay.ne.jp
Toyota: toyota.com
Hyundai: hyundai.com
Kia: kia.com
BMW: bmw.com bmw.de
Mercedes-Benz: mercedes-benz.com
Volkswagen: volkswagen.com volkswagen.de
Audi: audi.com audi.de
Porsche: porsche.com
Ford: ford.com
Xiaomi: xiaomi.com
OnePlus: oneplus.com
OPPO: oppo.com
vivo: vivo.com
realme: realme.com
Huawei: huawei.com
Nothing: nothing.tech
ASUS: asus.com
Acer: acer.com
LG: lg.com lge.com
Panasonic: panasonic.com
Philips: philips.com
Bosch: bosch.com
Siemens: siemens.com
Logitech: logitech.com logi.com
Anker: anker.com
GoPro: gopro.com
DJI: dji.com
Garmin: garmin.com
Fitbit: fitbit.com
Dyson: dyson.com
PUMA: puma.com
Decathlon: decathlon.com
lululemon: lululemon.com
Levi's: levi.com
Sephora: sephora.com
L'Oréal: loreal.com
Unilever: unilever.com
Nestlé: nestle.com
Coca-Cola: coca-cola.com
PepsiCo: pepsico.com
KFC: kfc.com
Burger King: bk.com
Pizza Hut: pizzahut.com
Subway: subway.com
Hyatt: hyatt.com
Accor: accor.com
IHG: ihg.com
Radisson: radissonhotels.com
Hostelworld: hostelworld.com
Skyscanner: skyscanner.net
KAYAK: kayak.com
Lime: li.me
Turkish Airlines: turkishairlines.com
KLM: klm.com
Cathay Pacific: cathaypacific.com
Qantas: qantas.com
JetBlue: jetblue.com
Alaska Airlines: alaskaair.com
Air Canada: aircanada.ca aircanada.com
Wizz Air: wizzair.com
Maersk: maersk.com
Aramex: aramex.com
Royal Mail: royalmail.com
Deutsche Bahn: bahn.de
Trainline: thetrainline.com
Standard Chartered: sc.com
Deutsche Bank: db.com deutsche-bank.de
UBS: ubs.com
BNP Paribas: bnpparibas.com
Lloyds Bank: lloydsbank.co.uk
NatWest: natwest.com natwest.co.uk
Western Union: westernunion.com
MoneyGram: moneygram.com
Skrill: skrill.com
Trading 212: trading212.com
Interactive Brokers: interactivebrokers.com
TradingView: tradingview.com
Bybit: bybit.com
KuCoin: kucoin.com
MetaMask: metamask.io
Phantom: phantom.com
Xbox: xbox.com
Ticketmaster: ticketmaster.com
StubHub: stubhub.com
HBO Max: hbomax.com
Paramount+: paramountplus.com
Crunchyroll: crunchyroll.com
SoundCloud: soundcloud.com
Deezer: deezer.com
TIDAL: tidal.com
Audible: audible.com
IMDb: imdb.com
Letterboxd: letterboxd.com
Plex: plex.tv
The Guardian: theguardian.com
The Washington Post: washingtonpost.com
The Wall Street Journal: wsj.com
Financial Times: ft.com
BBC: bbc.co.uk bbc.com
TED: ted.com
Skillshare: skillshare.com
MasterClass: masterclass.com
Brilliant: brilliant.org
Codecademy: codecademy.com
freeCodeCamp: freecodecamp.org
LeetCode: leetcode.com
Stack Overflow: stackoverflow.com
Product Hunt: producthunt.com
Y Combinator: ycombinator.com
Bluesky: bsky.app
Signal: signal.org
Accenture: accenture.com
Deloitte: deloitte.com
McKinsey: mckinsey.com
TSMC: tsmc.com
Qualcomm: qualcomm.com
Broadcom: broadcom.com
Micron: micron.com
Resend: resend.com
Convex: convex.dev
Raycast: raycast.com
Arc: arc.net
Brave: brave.com
DuckDuckGo: duckduckgo.com
Kagi: kagi.com
Tailscale: tailscale.com
ABN AMRO: abnamro.nl abnamro.com
AIB: aib.ie
ANZ: anz.com
Absa: absa.co.za absa.africa
BNY: bny.com
Banco de Chile: bancochile.cl
Banorte: banorte.com
Bendigo Bank: bendigobank.com.au
Boursorama: boursobank.com
CIBC: cibc.com
Central Bank of India: centralbank.bank.in
DNB: dnb.no
Dhanlaxmi Bank: dhan.bank.in dhanbank.com
Erste Group: erstegroup.com
Eurobank: eurobank.gr
Handelsbanken: handelsbanken.se handelsbanken.com
Indian Overseas Bank: iob.bank.in iob.in
Jana Small Finance Bank: jana.bank.in janabank.com
Jio Payments Bank: jiobank.in
KCB: kcbgroup.com
Karnataka Bank: karnatakabank.bank.in
KeyBank: key.com
Kiwibank: kiwibank.co.nz
NPCI: npci.org.in
Navy Federal: navyfederal.org
Nomura: nomura.com
Nordea: nordea.fi nordea.com nordea.se
Nu: nu.com.mx nu.com.co
OTP Bank: otpbank.hu
Sparkasse: sparkasse.de
Standard Bank: standardbank.co.za standardbank.com
TSB: tsb.co.uk
Tangerine: tangerine.ca
UCO Bank: uco.bank.in ucobank.com
Utkarsh Small Finance Bank: utkarsh.bank.in utkarsh.bank
mBank: mbank.pl
ttb: ttbbank.com
Ally: ally.com
BMO: bmo.com
Banamex: banamex.com citibanamex.com
Banco Galicia: bancogalicia.com.ar
BlackRock: blackrock.com
CaixaBank: caixabank.com caixabank.es
Crédit Mutuel: creditmutuel.fr
DKB: dkb.de
Eastern Bank: ebl.com.bd
Garanti BBVA: garantibbva.com.tr
Hang Seng Bank: hangseng.com
Hatton National Bank: hnb.lk
IDBI Bank: idbi.bank.in idbibank.in
LCL: lcl.fr
Metro Bank: metrobankonline.co.uk
Millennium BCP: millenniumbcp.pt
Mutual Trust Bank: mutualtrustbank.com
Nedbank: nedbank.co.za
OP: op.fi
Raiffeisen Bank International: rbinternational.com
Raiffeisen: raiffeisen.ch
SEB: seb.se
U.S. Bank: usbank.com
USAA: usaa.com
UnionBank: unionbankph.com
Westpac: westpac.com.au
Ziraat Bankası: ziraatbank.com.tr
Česká spořitelna: csas.cz
ASB: asb.co.nz
Alpha Bank: alpha.gr
BNP Paribas Fortis: bnpparibasfortis.be
BPCE: groupebpce.fr groupebpce.com
BPI: bpi.com.ph
Banque Misr: banquemisr.com
Bradesco: bradesco.com.br
Capitec: capitecbank.co.za
Citizens: citizensbank.com
Co-operative Bank: co-operativebank.co.uk
Comdirect: comdirect.de
Commercial Bank of Ceylon: combank.net
Commerzbank: commerzbank.de commerzbank.com
DCB Bank: dcb.bank.in dcbbank.com
Danske Bank: danskebank.com danskebank.dk
ESAF Small Finance Bank: esaf.bank.in esafbank.com
Intesa Sanpaolo: intesasanpaolo.com
Islami Bank Bangladesh: islamibankbd.com
La Banque Postale: labanquepostale.fr
NAB: nab.com.au
Northern Trust: northerntrust.com
Novo Banco: novobanco.pt
PKO Bank Polski: pkobp.pl
PNC: pnc.com
PostFinance: postfinance.ch
Punjab & Sind Bank: punjabandsind.bank.in
Rabobank: rabobank.nl rabobank.com
Shinhan Bank: shinhan.com
Société Générale: societegenerale.com societegenerale.fr
Suryoday Small Finance Bank: suryoday.bank.in suryodaybank.com
Swedbank: swedbank.se swedbank.com
Synchrony: synchrony.com
Techcombank: techcombank.com.vn
bunq: bunq.com
İş Bankası: isbank.com.tr
Access Bank: accessbankplc.com
Akbank: akbank.com
BBVA México: bbva.mx
BNZ: bnz.co.nz
BTG Pactual: btgpactual.com
Banco BPM: bancobpm.it
Banco de Bogotá: bancodebogota.com.co
Bangkok Bank: bangkokbank.com
Bank Pekao: pekao.com.pl
Consorsbank: consorsbank.de
Crédit Agricole: credit-agricole.fr credit-agricole.com
Desjardins: desjardins.com
Dutch-Bangla Bank: dutchbanglabank.com
Fifth Third Bank: 53.com
First Citizens: firstcitizens.com
Halifax: halifax.co.uk
Huntington: huntington.com
JPMorgan: jpmorgan.com
KBC: kbc.be kbc.com
Macquarie: macquarie.com
Metrobank: metrobank.com.ph
Nabil Bank: nabilbank.com
Nainital Bank: nainitalbank.co.in
Nationwide: nationwide.co.uk
RAKBANK: rakbank.ae
Reserve Bank of India: rbi.org.in
Scotiabank: scotiabank.com
Sonali Bank: sonalibank.com.bd
Truist: truist.com
UniCredit: unicredit.it unicredit.eu unicreditgroup.eu
VPBank: vpbank.com.vn
Vietcombank: vietcombank.com.vn
Virgin Money: virginmoney.com
ADCB: adcb.com
ANZ New Zealand: anz.co.nz
Agricultural Bank of China: abchina.com
Airtel Payments Bank: airtelbank.com airtel.bank.in
Al Rajhi Bank: alrajhibank.com.sa
Allied Bank: abl.com
Arab Bank: arabbank.com
BDO: bdo.com.ph
BIDV: bidv.com.vn
BNI: bni.co.id
BSI: bankbsi.co.id
Banco Inter: bancointer.com.br inter.co
Banco Macro: macro.com.ar
Banco Nación: bna.com.ar
Banco Sabadell: bancsabadell.com
Banco do Brasil: bb.com.br
BancoEstado: bancoestado.cl
Bancolombia: bancolombia.com
Bandhan Bank: bandhan.bank.in bandhanbank.com
Bank Alfalah: bankalfalah.com
Bank Hapoalim: bankhapoalim.co.il
Bank Leumi: leumi.co.il
Bank Muscat: bankmuscat.com
Bank Rakyat Indonesia: bri.co.id
Bank of China: bankofchina.com boc.cn
Bank of East Asia: hkbea.com
Bank of India: bankofindia.bank.in bankofindia.co.in
Bank of Ireland: boi.com
Bankinter: bankinter.com
Bci: bci.cl
Belfius: belfius.be
C6 Bank: c6bank.com.br
CIB Egypt: cibeg.com
CSB Bank: csb.bank.in csb.co.in
CTBC: ctbcbank.com
Caixa Geral de Depósitos: cgd.pt
Caixa: caixa.gov.br
Cathay United Bank: cathaybk.com.tw
China Construction Bank: ccb.com
China Merchants Bank: cmbchina.com
City Bank Bangladesh: thecitybank.com
City Union Bank: cityunionbank.bank.in
Co-operative Bank of Kenya: co-opbank.co.ke
Commonwealth Bank: cba.com.au commbank.com.au
Davivienda: davivienda.com
Dubai Islamic Bank: dib.ae
E.SUN Bank: esunbank.com
Ecobank: ecobank.com
Equitas Small Finance Bank: equitas.bank.in equitasbank.com
FNB: fnb.co.za
FinecoBank: finecobank.com
Fino Payments Bank: fino.bank.in
First Abu Dhabi Bank: bankfab.com
GTBank: gtbank.com
HBL: hbl.com
Hong Leong Bank: hlb.com.my
ICBC: icbc.com.cn
Indian Bank: indianbank.bank.in
Interbank: interbank.pe
Jammu & Kashmir Bank: jkb.bank.in
Julius Baer: juliusbaer.com
Karur Vysya Bank: kvb.bank.in
Kasikornbank: kasikornbank.com
Komerční banka: kb.cz
Krungsri: krungsri.com
Krungthai Bank: krungthai.com
Kuwait Finance House: kfh.com
Landbank: landbank.com
M&T Bank: mtb.com
MCB Bank: mcb.com.pk
MUFG: mufg.jp
Mashreq: mashreq.com mashreqbank.com
Meezan Bank: meezanbank.com
Mizuho: mizuhobank.co.jp
National Bank of Canada: nbc.ca bnc.ca
National Bank of Egypt: nbe.com.eg
National Bank of Greece: nbg.gr
National Bank of Kuwait: nbk.com
Piraeus Bank: piraeusbank.gr
Prime Bank: primebank.com.bd
Public Bank: publicbank.com.my
QNB: qnb.com
RBC: rbc.com
RBS: rbs.co.uk
RHB Bank: rhbgroup.com
Regions: regions.com
Riyad Bank: riyadbank.com
SCB: scb.co.th
SMBC: smbc.co.jp
SVC Bank: svc.bank.in svcbank.com
Sampath Bank: sampath.lk
Saraswat Bank: saraswat.bank.in saraswatbank.com
Saudi National Bank: alahli.com
South Indian Bank: southindianbank.bank.in southindianbank.com
State Street: statestreet.com
TD Bank: td.com
Tamilnad Mercantile Bank: tmb.bank.in
UBL: ubldigital.com
Ujjivan Small Finance Bank: ujjivansfb.bank.in ujjivansfb.in
VietinBank: vietinbank.vn
Woori Bank: wooribank.com
Yapı Kredi: yapikredi.com.tr
Zenith Bank: zenithbank.com
ČSOB: csob.cz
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
