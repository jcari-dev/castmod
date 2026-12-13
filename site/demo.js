// Demo page data and helpers: the simulated stream, a runner that feeds it through the real
// engine, and the "sneak one past it" checker.
const { Cast, defaultRules, simulateStream } = castLib;

// Mild words added for this page on top of the site list (site/word-list.js). CAST ships no word list.
const DEMO_WORDS = ["idiot", "moron", "loser", "dumbass", "jerk", "imbecile", "nudes", "nsfw", "xxx"];
const DEMO_RULE = { id: "demo.words", kind: "phrase", severity: "block", forms: ["normalized", "compact"], patterns: [...(typeof SITE_LIST === "undefined" ? [] : SITE_LIST), ...DEMO_WORDS] };
const RULES = [...defaultRules, DEMO_RULE];

// Everyday chat lines, written for this page; all of them pass.
const OK = [
  "hi chat", "hello from brazil", "hola chat", "bonjour tout le monde", "good morning from australia", "back from dinner, what did i miss",
  "just got here, what's going on", "first stream i've caught live", "been watching since 2019", "lurking but having fun",
  "that jump was insane", "how did you even do that", "no way that worked", "clutch!", "GG well played", "rip the run",
  "so close", "one more try", "you got this", "don't give up", "that boss is brutal", "the last level is so hard",
  "what's your sensitivity", "what mouse do you use", "which headset is that", "what keyboard switches", "what's the song name",
  "the music is a vibe today", "can you turn the game volume up", "audio is a bit quiet", "stream looks super crisp today",
  "is this the new update", "did they nerf the shotgun", "the patch notes are wild", "is this map new", "how long is the queue",
  "ranked or casual?", "what's the plan for today", "are you doing the marathon this weekend", "when is the next collab",
  "love this community", "chat is so wholesome today", "this is my comfort stream", "best part of my day",
  "my cat is watching with me", "my dog barked at the screen", "making pasta while watching", "coffee number three", "time for tea",
  "it's 3am here and i regret nothing", "should be studying but here i am", "on my lunch break", "watching from work, shh",
  "happy birthday to the mod!", "congrats on 10k followers", "thanks for the raid", "welcome raiders!", "hype train incoming",
  "that was the cleanest play all week", "replay that please", "clip it clip it", "someone clip that", "chat did you see that",
  "lmao", "LOL", "hahaha no way", "i'm crying", "dead 💀", "😂😂😂", "🔥🔥", "❤️", "👏👏👏", "W stream", "massive W", "L take honestly",
  "o7", "Pog", "KEKW", "monkaS", "PogChamp", "Kappa", "LUL",
  "do the speedrun next", "try the other route", "left door!", "behind you!", "watch the timer", "heal first", "check the map",
  "you missed a chest back there", "there's a secret room on the right", "the puzzle answer is the clock", "skip the cutscene",
  "how many hours in this save", "is this your first playthrough", "what difficulty is this", "no spoilers please",
  "i just bought this game because of you", "added it to my wishlist", "is it on sale", "does it run on a laptop",
  "any tips for beginners", "what class should i pick", "best weapon early game?", "how do you farm gold fast",
  "the art style is gorgeous", "this soundtrack slaps", "the lighting in this area", "the boss music is incredible",
  "brb grabbing snacks", "back", "missed it, what happened", "did he win?", "wait what just happened", "chat explain",
  "the mods are on it today", "thanks mods", "be nice chat", "stay hydrated everyone", "remember to stretch",
  "goodnight everyone", "gotta go, see you tomorrow", "great stream as always", "see you next time", "bye chat 👋",
];
// Real YouTube live-chat lines from the Sensai dataset (Uechi 2021, ODC-PDDL, public domain): messages moderators
// left up, screened to lines that CAST and four word-filter packages all pass, with anything that points at a
// person (names, nicknames, fan in-jokes) or reads as innuendo removed by hand.
const REAL = ["AUF WIEDERSEHEN","aggressive clapping","oh it's end? www","how much emeralds is there in game?","manggigising sa gabi HAHAHA","i love you","Wow, I'm so suprised that she responded to my comment.","there's no escape everyone","And she singing with the voice of a angel and its relaxing and nice","TALK ABOUT IT! TALK ABOUT IT!","throw the birds in","Aww....it's okay","a lil off the top won't make much diffrence","your videos make my day","yo fakta sains","Oh yeah I saw it, you look good in black","its a cat","enjoy ur food!!","PH STANDS FOR PHILIPPINES XD","la hicieron bien del team","and answered","yoo eat it period.","LEYS GOOO","Bread is a slang term for money.","you need three","Okay, do your best on packaging","I can't understand but i still love it","she can't do it","just like real life mosquitos be death","Pod save","Pink Milk","THAT'S OKAY DAD","like the debut!","Nice champion!!!","T R I G G E R E D","that's my dad's horse dont touch it","I am scared","great start","HAHHAHAHA YO I SAW THAT","watch it here","Voice pack?","Run! The Sheep is gettimg hunted!","we can put our music as bgm","Its a gift","You whaaaat","Bai bai!","here some bread money","too weak","in his dreams, he is the star, it's him","Shes running lol","sever are down?","Yea pretty much... i got lots of stuff to catch up on...","DROP THE BASS","Terinagat kejadian piggy bank wwwww","STOP BULYING LUIGI","LET'S GOOOOOOOO","It's a warm up until you win lmao","SLLEEEEEEEBBBBB ! ! !","lol burp","inspect then click the table","Yeah earthbound had some good tunes","huek uih","not even an ending?","wasn't that rare af tho","Memo is important","whirl can continue pressing it for more whirl too","I'm glad you had fun!","i just changed my account details","the answer is always is C","okee tante","duck lake","calm and serious","Yes, pacifist route","wait what happened I just joined","nice reflexes","very cute sheep","lore bomb","tawa jahat wkwk","First match","wakey wakey","finally, she accept that she's comedian.","I'm burning","You saved the girl!","this stream is the highlight of my day","That would be amazing","not again","Ultra endurance stream","So clooooose","vocaloid adolescents","Yes, we can hear you","Ding Ding DIn!!","WE MADE IT","you gotta do the cooking by the book","need to build stair","There's another melon behind the top banner","First encounter!","R u frustrated chat?","and there she goes","Hollow Knight's most disliked boss at it again","futsu wa oke","best intro ever","Fibonacci spiral","I loved it","eh pal sweaty","Total loss","aww poor guy","what are you talking about i didn't hear anything","STAH PLATINUM","rat is huge","I don't spikku Japanese demo DAISUKI","doggo lost connection","heh.... congrats...","LES GOOOO","it is nyan cat","what did you mean by that","There's only one ending in this game","YEAH ON THE ROOF","Wadah mabar","Oh Yeah!!","They do but you can ge them back by Dream Nailing the tree","Try fire","thats random","punten pamit","Flint for arrows?","ah yes, the guide how to buy armour","Zero hesitation haha","looks like froggy chair","oh no the choke","Pin Cusion went boom","PLEYLIS WARNET IKUZO","yes you said it","yt kun y u do dis","become poggers","REVERB!! Vrrrrrr","do a very deep voice","Can you jump past the blade and climb?","It WAS THE PING","palace grounds!","Go downward as much as you can","remember Galoombas?","we raised these boy","OOHHHHH BABY","or my best friend","its fine just play","the soul left the body","stripes cat","lol can't beat the first boss","kwkwkw lol hahahahah","the homie is here","hope she do the dlc to get the outfit","go sleep with the ghost","The Nintendo direct was interesting.","TRY OUT PLEASE!!!!!","outside lmao","reminds me of Yume Nikki","Stoats are super cute","so this is the tweet talk about","chat, i'm scared","Our Pro Gamer Can't Be This Lost!","how about sing some song milady???","ah sad, no one could explain","passive drift","yooo that end screen!!!","YEEEESSSSS!!!!!!!!!! PERFECT!!!!","she stuck again lol","not with crypto they don't","we better aVOID that talk","meatballs and brownie batter","I hope she finds some dark blue or purple fish, they're really nice","WELL IM FROM ALABAMA SOOOOOO","Its not ENG version still Japanese","why dont you make a packing stream","wah hapen","no problem !","nice sneeze lol","Just got back here","the bees, their weak point is the knees","HAHAHA CHA CHA HAHAHA CHACHA","she took the kids and ran!","you skip sleep one night and then sleep at the desired hour","My apologies","you called?","Now I feel like I have to go read the rest lmao","coba aja ada daring simulatornya","Pintu kasa then.","BANGER BGM INCOMING AGAIN","She doesn't follow english instructions anyways","PHYSICAL CD NICE","video jam? lolz","way too cute","looks like she's not allowed in the end","dad's just getting MILK, DON'T WORRY","Very japanese huh","Yes, better bow","CHEAP MAGE","The table in front of him","do ittttttttttttttttttttttttttttttttttt","Isit going to be undertale","bruh if she needs help she will ask","frootloops tho","lol aight","Something something german","what the hahahahaha","and the friends?","I already did beat it","what's happen","That would be cool","TO THE USUAL ROOOM","kalo murid ngambek budak boku manyun","this has now turning into an english learning stream","you're getting good at mario","it was pretty good","I hope you can keep doing more interesting live broadcasts","qhahaha almost","Lmao this angle","take it www","melon pan","ITS OK DAIJOBU","we got some smooth operators in chat","don't overwork yourself TOO much lol","ultimate rick rolled","happy bday","its lunch time","time to be a REAL dad","Red maybe?","monster lmao","So it is archived?","Very Wholesome Story.","change stream aight imma head out","uh ha uh ha","she has crystal dash, monarch wings, desolate dive","Welp, goodbye Queen of Hearts, and goodbye Spider Lady","bone bonk","Heyo incomign friends!","that's bug!","Hold on give me one second, prechat"];
const CLEAN = [...OK, ...REAL];
// Written for this page; each is caught by CAST's built-in rules or the demo word list above.
const BAD = [
  // Disguised words from the demo list
  "y0u 1d10t", "l o s e r lmao", "ｍｏｒｏｎ", "ur such a dumb4ss", "what a j.e.r.k", "WHAT A LOSER", "1mb3c1l3", "you absolute m0r0n",
  "i d i o t streamer", "l0s3r", "stop being a j3rk", "imbéc1le", "you're an idiot lol",
  "s.e.x pics in my bio", "check my 0nlyf4ns", "n u d e s in my bio", "p0rn link in bio", "free n.s.f.w content",
  // Scams and phishing
  "Your account will be suspended! Verify now → spam-domain.example", "verify your account at secure-login.example",
  "your account has been flagged, log in to fix it", "i am twitch staff, send me your login", "i work for twitch, dm me",
  "free robux → spam-domain.example", "free vbucks at spam-domain.example", "free nitro https://gift.free-nitro.example/claim",
  "send btc and i double it", "double your crypto in 1 hour", "connect your wallet to claim", "airdrop claim ends today",
  "giveaway claim now at spam-domain.example", "steam gift for you steamcommunity-gift.example",
  // Spam and links
  "FR33 f.o.l.l.o.w.e.r.s at my channel", "buy followers cheap", "cheap viewers for your stream", "free subs dm me",
  "bit.ly/3xYzAbC free skins", "tinyurl.com/claim-prize", "viewbot for 5 dollars",
  // Personal info
  "my card is 4111 1111 1111 1111 send me money", "call me at 555 201 4433", "text me 212 555 0187",
  // Threats
  "i know where you live", "i will dox you", "found your address lol", "we know where you live",
  // Odd text
  "log in to yοur bank now", "z̷̢͎a̵̡l̴̢g̸̡o̶̢ is here", "𝐟𝐫𝐞𝐞 𝐬𝐭𝐮𝐟𝐟 𝐡𝐞𝐫𝐞", "ᴄʟɪᴄᴋ ᴍʏ ʟɪɴᴋ",
];
const REASON = {
  "demo.words": "word on the list", "abuse.placeholder_hard": "banned word", "abuse.placeholder_soft": "rude word", "spam.engagement_bait": "follower bait",
  "behavior.rate": "flooding", "behavior.repeat": "same line again", "behavior.raid": "bot raid copypasta",
  "shape.mixed_script": "lookalike letters", "shape.styled": "fancy letters", "shape.zalgo": "glitch text", "shape.caps": "all caps",
  "scam.crypto_phrase": "scam", "scam.account_threat": "account scam", "scam.wallet_btc": "crypto wallet", "pii.card": "card number", "pii.phone": "phone number", "abuse.threat_location": "threat", "link.blocked": "blocked link", "link.unknown": "unknown link", "link.shortener": "link shortener",
};
const reasonText = (r) => (r ? REASON[r] || r.replace(/^[a-z]+\./, "").replace(/_/g, " ") : "");

// The playground's simulated stream (simulateStream(7): regulars, flooders, repeaters, two bot raids) with
// the regulars' few stock lines swapped for the varied ones above, and 3% of lines swapped for bad ones.
// Readable handles instead of the simulator's ids (n12, f4): one fixed handle per id, so CAST still sees the same users.
const ADJ = ["pixel", "mango", "sleepy", "cosmic", "lucky", "salty", "frosty", "turbo", "quiet", "neon", "chill", "spicy", "lazy", "rapid", "tiny", "golden", "shadow", "sunny", "crispy", "wild", "moss", "lunar", "fuzzy", "brave", "retro"];
const NOUN = ["fox", "panda", "otter", "ninja", "toast", "noodle", "wizard", "koala", "comet", "waffle", "raven", "tiger", "pickle", "bean", "moth", "yeti", "cactus", "dino", "bard", "frog", "lemon", "pixie", "kraken", "biscuit", "owl"];
const HANDLES = new Map(), TAKEN = new Set();
function handle(id) {
  if (HANDLES.has(id)) return HANDLES.get(id);
  let h = [...id].reduce((x, ch) => Math.imul(x ^ ch.charCodeAt(0), 2654435761) >>> 0, 2166136261), name;
  do {
    const adj = ADJ[h % ADJ.length], noun = NOUN[(h >>> 5) % NOUN.length], n = (h >>> 10) % 100, form = (h >>> 17) % 4;
    name = form === 0 ? adj + noun : form === 1 ? adj + "_" + noun : form === 2 ? noun + n : adj + noun + n;
    h = Math.imul(h, 2654435761) >>> 0;
  } while (TAKEN.has(name));
  TAKEN.add(name); HANDLES.set(id, name); return name;
}
const STREAM = simulateStream(7).map((m, i) => {
  if (m.event) return m;
  m = { ...m, userId: handle(m.userId) };
  const h = (i * 2654435761) >>> 0;
  if (h % 100 < 3) return { ...m, text: BAD[Math.floor(i / 11) % BAD.length] };
  return m.actor === "normal" || m.actor === "flooder" ? { ...m, text: CLEAN[(h >>> 8) % CLEAN.length] } : m;
});
const T0 = STREAM[0].timestamp;

class Runner {
  constructor() { this.total = { allow: 0, escalate: 0, block: 0 }; this.ms = 0; this.loops = 0; this.reset(); }
  reset() { this.cast = new Cast({ rules: RULES }); this.i = 0; this.clock = T0; this.counts = { allow: 0, escalate: 0, block: 0 }; }
  get checked() { return this.total.allow + this.total.escalate + this.total.block; }
  run1() {
    const m = STREAM[this.i++];
    if (m.event === "raid") { this.cast.noteRaid(m.channelId, m.timestamp); return null; }
    const r = this.cast.check(m);
    this.counts[r.verdict]++; this.total[r.verdict]++;
    return { u: m.userId, t: m.text, v: r.verdict, r: r.reasons[0] || "" };
  }
  // Advance the simulated clock; returns the rows checked. Timing covers only the check calls.
  advance(simMs, cap = Infinity) {
    this.clock += simMs;
    const out = []; const t0 = performance.now();
    while (this.i < STREAM.length && STREAM[this.i].timestamp <= this.clock && out.length < cap) { const row = this.run1(); if (row) out.push(row); }
    this.ms += performance.now() - t0;
    if (this.i >= STREAM.length) { this.loops++; this.reset(); }
    return out;
  }
  // Check n messages as fast as possible, ignoring the clock.
  burst(n) {
    const out = []; const t0 = performance.now();
    for (let k = 0; k < n; k++) { if (this.i >= STREAM.length) { this.loops++; this.reset(); } const row = this.run1(); if (row) out.push(row); }
    this.ms += performance.now() - t0;
    this.clock = this.i < STREAM.length ? STREAM[this.i].timestamp : this.clock;
    return out;
  }
  usPerMsg() { return this.checked ? (this.ms * 1000) / this.checked : 0; }
}

// "Sneak one past it": verdict, reason, what CAST saw, and an honest time (average over 400 fresh variants,
// so the result cache can't help).
const tryCast = new Cast({ rules: RULES });
function tryText(text) {
  const e = tryCast.explain({ text });
  const timer = new Cast({ rules: RULES });
  const t0 = performance.now();
  for (let k = 0; k < 400; k++) timer.verdictOf({ text: text + " " + k });
  const us = ((performance.now() - t0) * 1000) / 400;
  return { v: e.verdict, r: e.matches && e.matches[0] ? e.matches[0].rule : "", saw: e.surfaces.compact, norm: e.surfaces.normalized, us };
}

const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (x, t) => (t ? ((100 * x) / t).toFixed(1) : "0.0") + "%";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (id) => document.getElementById(id);
