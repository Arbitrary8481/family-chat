// Global state
let socket;
let currentUser = null;

function getStoredChannel() {
    // Only trust a stored channel if it still actually exists — an admin
    // may have deleted it since it was last saved.
    try {
        const stored = localStorage.getItem('lastChannel');
        if (stored && document.querySelector(`.channel[data-channel="${CSS.escape(stored)}"]`)) {
            return stored;
        }
    } catch (e) {}
    return null;
}

// Home Assistant 2026.2+ shows this app inside its /app/<slug> page and,
// once asked with subscribe-properties, posts any extra path from that
// page's address to the app. A tapped notification opens
// /app/<slug>/channel/<channel> (see notification_link() server-side),
// so that path picks the channel. The address is then reset to the plain
// app page; otherwise the same path, re-sent whenever the phone rotates,
// or a reload, would keep pulling you back to that channel.
// True once Home Assistant's app page has answered subscribe-properties,
// which means it also accepts home-assistant/navigate.
let inHomeAssistantAppPanel = false;

function listenForHomeAssistantRoute() {
    if (window.parent === window) return;
    window.addEventListener('message', (e) => {
        if (e.source !== window.parent || e.origin !== window.location.origin) return;
        const data = e.data;
        if (data && data.type === 'home-assistant/properties' && data.route) {
            inHomeAssistantAppPanel = true;
            handleHomeAssistantRoute(data.route);
        }
    });
    window.parent.postMessage({ type: 'home-assistant/subscribe-properties' }, window.location.origin);
}

function handleHomeAssistantRoute(route) {
    const match = /^\/channel\/([^/]+)/.exec(route.path || '');
    if (!match) return;
    let slug = null;
    try {
        slug = decodeURIComponent(match[1]);
    } catch (e) {}
    if (slug && slug !== currentChannel && document.querySelector(`.channel[data-channel="${CSS.escape(slug)}"]`)) {
        switchChannel(slug);
    }
    if (typeof route.prefix === 'string' && route.prefix.startsWith('/app/')) {
        window.parent.postMessage({
            type: 'home-assistant/navigate',
            path: route.prefix,
            options: { replace: true },
        }, window.location.origin);
    }
}

let currentChannel = getStoredChannel() || window.DEFAULT_CHANNEL || 'general';
let selectedFile = null;

// --- Typing indicator state ---
// Who's currently shown as typing in whichever channel is presently
// open, keyed by sender_id: { name, timeout }. Only ever holds entries
// for the current channel — a socket only ever receives 'typing'/
// 'stop_typing' events for whatever room it's actually joined (see
// on_join() server-side, which leaves every other room first), so
// there's nothing to filter by channel here; switchChannel() clears
// this outright when it leaves the old room.
let typingUsers = {};
// Whether *this* client has told the server it's currently typing —
// tracked locally so notifyTypingStarted() only emits 'typing' once
// per burst of keystrokes rather than on every single one.
let amTyping = false;
let typingStopTimer = null;
// How long to wait after the last keystroke before deciding someone's
// stopped typing — both when deciding to emit our own stop_typing, and
// (with a little extra slack, see handleTypingEvent()) as the timeout
// that auto-clears someone else's indicator if their own stop_typing
// is ever lost (a dropped connection, a closed tab).
const TYPING_STOP_DELAY_MS = 3000;
let customEmojis = {};
let recentEmojis = JSON.parse(localStorage.getItem('recentEmojis') || '[]');
// Which emoji tab is currently selected — restored when a search is
// cleared, since a search temporarily takes over the grid regardless of
// which tab is active.
let currentEmojiCategory = 'recent';
// Which message (if any) the emoji picker is currently choosing a
// reaction for. null means it's in its normal "insert into the
// composer" mode. Set by openReactionPicker(), cleared whenever the
// picker closes.
let emojiPickerContext = null;
// Which message (if any) the "move to another channel" picker is
// currently open for. Same null-means-closed convention as
// emojiPickerContext above. Set by openMoveChannelPicker(), cleared
// whenever the picker closes.
let moveChannelPickerContext = null;

// Standard emoji categories
const emojiCategories = {
    people: ['😀','😃','😄','😁','😅','😂','🤣','😊','😇','🙂','🙃','😉','😌','😍','🥰','😘','😗','😙','😚','😋','😛','😝','😜','🤪','🤨','🧐','🤓','😎','🥸','🤩','🥳','😏','😒','😞','😔','😟','😕','🙁','☹️','😣','😖','😫','😩','🥺','😢','😭','😤','😠','😡','🤬','🤯','😳','🥵','🥶','😱','😨','😰','😥','😓','🤗','🤔','🤭','🤫','🤥','😶','😐','😑','😬','🙄','😯','😦','😧','😮','😲','🥱','😴','🤤','😪','😵','🤐','🥴','🤢','🤮','🤧','😷','🤒','🤕','🤑','🤠','😈','👿','👹','👺','🤡','💩','👻','💀','☠️','👽','👾','🤖','🎃','😺','😸','😹','😻','😼','😽','🙀','😿','😾','🤲','👐','🙌','👏','🤝','👍','👎','👊','✊','🤛','🤜','🤞','✌️','🤟','🤘','👌','🤏','👈','👉','👆','👇','☝️','✋','🤚','🖐️','🖖','👋','🤙','💪','🦾','🖕','✍️','🙏','🦶','🦵','🦿','💄','💋','👄','🦷','👅','👂','🦻','👃','👣','👁️','👀','🧠','🫀','🫁','🦴','🦷','👀','💯'],
    nature: ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐽','🐸','🐵','🙈','🙉','🙊','🐒','🐔','🐧','🐦','🐤','🐣','🐥','🦆','🦅','🦉','🦇','🐺','🐗','🐴','🦄','🐝','🐛','🦋','🐌','🐞','🐜','🦟','🦗','🕷️','🕸️','🦂','🐢','🐍','🦎','🦖','🦕','🐙','🦑','🦐','🦞','🦀','🐡','🐠','🐟','🐬','🐳','🐋','🦈','🐊','🐅','🐆','🦓','🦍','🦧','🐘','🦛','🦏','🐪','🐫','🦒','🦘','🐃','🐂','🐄','🐎','🐖','🐏','🐑','🦙','🐐','🦌','🐕','🐩','🦮','🐕‍🦺','🐈','🐈‍⬛','🐓','🦃','🦚','🦜','🦢','🦩','🕊️','🐇','🦝','🦨','🦡','🦦','🦥','🐁','🐀','🐿️','🦔','🐾','🐉','🐲','🌵','🎄','🌲','🌳','🌴','🌱','🌿','☘️','🍀','🎍','🎋','🍃','🍂','🍁','🍄','🐚','🌾','💐','🌷','🌹','🥀','🌺','🌸','🌼','🌻','🌞','🌝','🌛','🌜','🌚','🌕','🌖','🌗','🌘','🌑','🌒','🌓','🌔','🌙','🌎','🌍','🌏','🪐','💫','⭐','🌟','✨','⚡','🔥','💥','☄️','☀️','🌤️','⛅','🌥️','🌦️','🌈','☁️','🌧️','⛈️','🌩️','🌨️','❄️','☃️','⛄','🌬️','💨','💧','💦','☔','☂️','🌊','🌫️'],
    food: ['🍏','🍎','🍐','🍊','🍋','🍌','🍉','🍇','🍓','🍈','🍒','🍑','🍍','🥝','🥥','🥑','🍆','🍅','🌶️','🥒','🥬','🥦','🧄','🧅','🍄','🥜','🌰','🍞','🥐','🥖','🥨','🥯','🥞','🧇','🧀','🍖','🍗','🥩','🥓','🍔','🍟','🍕','🌭','🥪','🌮','🌯','🥙','🧆','🥚','🍳','🥘','🍲','🥣','🥗','🍿','🧈','🧂','🥫','🍱','🍘','🍙','🍚','🍛','🍜','🍝','🍠','🍢','🍣','🍤','🍥','🍡','🍦','🍧','🍨','🍩','🍪','🎂','🍰','🧁','🥧','🍫','🍬','🍭','🍮','🍯','🍼','🥛','☕','🍵','🧃','🥤','🍶','🍺','🍻','🥂','🍷','🥃','🍸','🍹','🧉','🍾','🧊','🥄','🍴','🍽️','🥣','🥡','🥢','🧂'],
    activities: ['⚽','🏀','🏈','⚾','🥎','🎾','🏐','🏉','🥏','🎱','🪀','🏓','🏸','🏒','🏑','🥍','🏏','🥅','⛳','🪁','🏹','🎣','🤿','🥊','🥋','🎽','🛹','🛷','⛸️','🥌','🎿','⛷️','🏂','🏋️','🤼','🤽','🤾','🤺','🏇','⛷️','🏂','🏌️','🏄','🚣','🏊','⛹️','🏋️','🚴','🚵','🎽','🎿','🛷','🥅','⛳','🎣','🎽','🎿','🎯','🎱','🔮','🧿','🎮','🕹️','🎰','🎲','🧩','🧸','🪅','🪆','♠️','♥️','♦️','♣️','♟️','🃏','🀄','🎴','🎭','🖼️','🎨','🧵','🧶','🥼','🥽','🥾','🥿','👟','👞','🥾','🥿','👠','👡','👢','👑','👒','🎩','🎓','🧢','⛑️','📿','💄','💍','💎','🔇','🔈','🔉','🔊','📢','📣','📯','🔔','🔕','🎼','🎵','🎶','🎙️','🎚️','🎛️','🎤','🎧','📻','🎷','🎸','🎹','🎺','🎻','🪕','🥁','📱','📲','☎️','📞','📟','📠','🔋','🔌','💻','🖥️','🖨️','⌨️','🖱️','🖲️','💽','💾','💿','📀','🧮','🎥','🎞️','📽️','🎬','📺','📷','📸','📹','📼','🔍','🔎','🕯️','💡','🔦','🏮','🪔','📔','📕','📖','📗','📘','📙','📚','📓','📒','📃','📜','📄','📰','🗞️','📑','🔖','🏷️','💰','🪙','💴','💵','💶','💷','💸','💳','🧾','💹','✉️','📧','📨','📩','📤','📥','📦','📫','📪','📬','📭','📮','🗳️','✏️','✒️','🖋️','🖊️','🖌️','🖍️','📝','💼','📁','📂','🗂️','📅','📆','🗒️','🗓️','📇','📈','📉','📊','📋','📌','📍','📎','🖇️','📏','📐','✂️','🗃️','🗄️','🗑️','🔒','🔓','🔏','🔐','🔑','🗝️','🔨','🪓','⛏️','⚒️','🛠️','🗡️','⚔️','🔫','🏹','🛡️','🔧','🔩','⚙️','🗜️','⚖️','🦯','🔗','⛓️','🧰','🧲','🧪','🧫','🧬','🔬','🔭','📡','💉','🩸','💊','🩹','🩺','🌡️','🚽','🚰','🚿','🛁','🛀','🧴','🧷','🧹','🧺','🧻','🧼','🧽','🧯','🛒','🚬','⚰️','⚱️','🗿','🚂','🚃','🚄','🚅','🚆','🚇','🚈','🚉','🚊','🚝','🚞','🚋','🚌','🚍','🚎','🚐','🚑','🚒','🚓','🚔','🚕','🚖','🚗','🚘','🚙','🚚','🚛','🚜','🏎️','🏍️','🛵','🦽','🦼','🛺','🚲','🛴','🛹','🛼','🚏','🛣️','🛤️','🛢️','⛽','🚨','🚥','🚦','🛑','🚧','⚓','⛵','🛶','🚤','🛳️','⛴️','🚢','✈️','🛩️','🛫','🛬','🪂','💺','🚁','🚟','🚠','🚡','🛰️','🚀','🛸','🛎️','🧳','⌛','⏳','⌚','⏰','⏱️','⏲️','🕰️','🕛','🕧','🕐','🕜','🕑','🕝','🕒','🕞','🕓','🕟','🕔','🕠','🕕','🕡','🕖','🕢','🕗','🕣','🕘','🕤','🕙','🕥','🕚','🕦','🌑','🌒','🌓','🌔','🌕','🌖','🌗','🌘','🌙','🌚','🌛','🌜','🌡️','☀️','🌝','🌞','🪐','⭐','🌟','🌠','🌌','☁️','⛅','⛈️','🌤️','🌥️','🌦️','🌧️','🌨️','🌩️','🌪️','🌫️','🌬️','🌀','🌈','🌂','☂️','☔','⛱️','⚡','❄️','☃️','⛄','☄️','🔥','💧','🌊']
};

// Searchable names for the unicode emoji above (generated from the
// `emoji` Python package's canonical CLDR short names), so the search
// box has something meaningful to match against — the raw characters
// themselves obviously aren't searchable text.
const emojiNames = {
'😀':'grinning face','😃':'grinning face with big eyes','😄':'grinning face with smiling eyes','😁':'beaming face with smiling eyes','😅':'grinning face with sweat','😂':'face with tears of joy','🤣':'rolling on the floor laughing','😊':'smiling face with smiling eyes','😇':'smiling face with halo','🙂':'slightly smiling face','🙃':'upside-down face','😉':'winking face','😌':'relieved face','😍':'smiling face with heart-eyes','🥰':'smiling face with hearts','😘':'face blowing a kiss','😗':'kissing face',
'😙':'kissing face with smiling eyes','😚':'kissing face with closed eyes','😋':'face savoring food','😛':'face with tongue','😝':'squinting face with tongue','😜':'winking face with tongue','🤪':'zany face','🤨':'face with raised eyebrow','🧐':'face with monocle','🤓':'nerd face','😎':'smiling face with sunglasses','🥸':'disguised face','🤩':'star-struck','🥳':'partying face','😏':'smirking face','😒':'unamused face','😞':'disappointed face','😔':'pensive face','😟':'worried face','😕':'confused face',
'🙁':'slightly frowning face','☹️':'frowning face','😣':'persevering face','😖':'confounded face','😫':'tired face','😩':'weary face','🥺':'pleading face','😢':'crying face','😭':'loudly crying face','😤':'face with steam from nose','😠':'angry face','😡':'enraged face','🤬':'face with symbols on mouth','🤯':'exploding head','😳':'flushed face','🥵':'hot face','🥶':'cold face','😱':'face screaming in fear','😨':'fearful face','😰':'anxious face with sweat','😥':'sad but relieved face','😓':'downcast face with sweat',
'🤗':'smiling face with open hands','🤔':'thinking face','🤭':'face with hand over mouth','🤫':'shushing face','🤥':'lying face','😶':'face without mouth','😐':'neutral face','😑':'expressionless face','😬':'grimacing face','🙄':'face with rolling eyes','😯':'hushed face','😦':'frowning face with open mouth','😧':'anguished face','😮':'face with open mouth','😲':'astonished face','🥱':'yawning face','😴':'sleeping face','🤤':'drooling face','😪':'sleepy face','😵':'face with crossed-out eyes','🤐':'zipper-mouth face',
'🥴':'woozy face','🤢':'nauseated face','🤮':'face vomiting','🤧':'sneezing face','😷':'face with medical mask','🤒':'face with thermometer','🤕':'face with head-bandage','🤑':'money-mouth face','🤠':'cowboy hat face','😈':'smiling face with horns','👿':'angry face with horns','👹':'ogre','👺':'goblin','🤡':'clown face','💩':'pile of poo','👻':'ghost','💀':'skull','☠️':'skull and crossbones','👽':'alien','👾':'alien monster','🤖':'robot','🎃':'jack-o-lantern','😺':'grinning cat','😸':'grinning cat with smiling eyes',
'😹':'cat with tears of joy','😻':'smiling cat with heart-eyes','😼':'cat with wry smile','😽':'kissing cat','🙀':'weary cat','😿':'crying cat','😾':'pouting cat','🤲':'palms up together','👐':'open hands','🙌':'raising hands','👏':'clapping hands','🤝':'handshake','👍':'thumbs up','👎':'thumbs down','👊':'oncoming fist','✊':'raised fist','🤛':'left-facing fist','🤜':'right-facing fist','🤞':'crossed fingers','✌️':'victory hand','🤟':'love-you gesture','🤘':'sign of the horns','👌':'OK hand','🤏':'pinching hand',
'👈':'backhand index pointing left','👉':'backhand index pointing right','👆':'backhand index pointing up','👇':'backhand index pointing down','☝️':'index pointing up','✋':'raised hand','🤚':'raised back of hand','🖐️':'hand with fingers splayed','🖖':'vulcan salute','👋':'waving hand','🤙':'call me hand','💪':'flexed biceps','🦾':'mechanical arm','🖕':'middle finger','✍️':'writing hand','🙏':'folded hands','🦶':'foot','🦵':'leg','🦿':'mechanical leg','💄':'lipstick','💋':'kiss mark','👄':'mouth',
'🦷':'tooth','👅':'tongue','👂':'ear','🦻':'ear with hearing aid','👃':'nose','👣':'footprints','👁️':'eye','👀':'eyes','🧠':'brain','🫀':'anatomical heart','🫁':'lungs','🦴':'bone','🐶':'dog face','🐱':'cat face','🐭':'mouse face','🐹':'hamster','🐰':'rabbit face','🦊':'fox','🐻':'bear','🐼':'panda','🐨':'koala','🐯':'tiger face','🦁':'lion','🐮':'cow face','🐷':'pig face','🐽':'pig nose','🐸':'frog','🐵':'monkey face','🙈':'see-no-evil monkey','🙉':'hear-no-evil monkey','🙊':'speak-no-evil monkey',
'🐒':'monkey','🐔':'chicken','🐧':'penguin','🐦':'bird','🐤':'baby chick','🐣':'hatching chick','🐥':'front-facing baby chick','🦆':'duck','🦅':'eagle','🦉':'owl','🦇':'bat','🐺':'wolf','🐗':'boar','🐴':'horse face','🦄':'unicorn','🐝':'honeybee','🐛':'bug','🦋':'butterfly','🐌':'snail','🐞':'lady beetle','🐜':'ant','🦟':'mosquito','🦗':'cricket','🕷️':'spider','🕸️':'spider web','🦂':'scorpion','🐢':'turtle','🐍':'snake','🦎':'lizard','🦖':'T-Rex','🦕':'sauropod','🐙':'octopus','🦑':'squid','🦐':'shrimp',
'🦞':'lobster','🦀':'crab','🐡':'blowfish','🐠':'tropical fish','🐟':'fish','🐬':'dolphin','🐳':'spouting whale','🐋':'whale','🦈':'shark','🐊':'crocodile','🐅':'tiger','🐆':'leopard','🦓':'zebra','🦍':'gorilla','🦧':'orangutan','🐘':'elephant','🦛':'hippopotamus','🦏':'rhinoceros','🐪':'camel','🐫':'two-hump camel','🦒':'giraffe','🦘':'kangaroo','🐃':'water buffalo','🐂':'ox','🐄':'cow','🐎':'horse','🐖':'pig','🐏':'ram','🐑':'ewe','🦙':'llama','🐐':'goat','🦌':'deer','🐕':'dog','🐩':'poodle','🦮':'guide dog',
'🐕‍🦺':'service dog','🐈':'cat','🐈‍⬛':'black cat','🐓':'rooster','🦃':'turkey','🦚':'peacock','🦜':'parrot','🦢':'swan','🦩':'flamingo','🕊️':'dove','🐇':'rabbit','🦝':'raccoon','🦨':'skunk','🦡':'badger','🦦':'otter','🦥':'sloth','🐁':'mouse','🐀':'rat','🐿️':'chipmunk','🦔':'hedgehog','🐾':'paw prints','🐉':'dragon','🐲':'dragon face','🌵':'cactus','🎄':'Christmas tree','🌲':'evergreen tree','🌳':'deciduous tree','🌴':'palm tree','🌱':'seedling','🌿':'herb','☘️':'shamrock','🍀':'four leaf clover',
'🎍':'pine decoration','🎋':'tanabata tree','🍃':'leaf fluttering in wind','🍂':'fallen leaf','🍁':'maple leaf','🍄':'mushroom','🐚':'spiral shell','🌾':'sheaf of rice','💐':'bouquet','🌷':'tulip','🌹':'rose','🥀':'wilted flower','🌺':'hibiscus','🌸':'cherry blossom','🌼':'blossom','🌻':'sunflower','🌞':'sun with face','🌝':'full moon face','🌛':'first quarter moon face','🌜':'last quarter moon face','🌚':'new moon face','🌕':'full moon','🌖':'waning gibbous moon','🌗':'last quarter moon','🌘':'waning crescent moon',
'🌑':'new moon','🌒':'waxing crescent moon','🌓':'first quarter moon','🌔':'waxing gibbous moon','🌙':'crescent moon','🌎':'globe showing Americas','🌍':'globe showing Europe-Africa','🌏':'globe showing Asia-Australia','🪐':'ringed planet','💫':'dizzy','⭐':'star','🌟':'glowing star','✨':'sparkles','⚡':'high voltage','🔥':'fire','💥':'collision','☄️':'comet','☀️':'sun','🌤️':'sun behind small cloud','⛅':'sun behind cloud','🌥️':'sun behind large cloud','🌦️':'sun behind rain cloud','🌈':'rainbow',
'☁️':'cloud','🌧️':'cloud with rain','⛈️':'cloud with lightning and rain','🌩️':'cloud with lightning','🌨️':'cloud with snow','❄️':'snowflake','☃️':'snowman','⛄':'snowman without snow','🌬️':'wind face','💨':'dashing away','💧':'droplet','💦':'sweat droplets','☔':'umbrella with rain drops','☂️':'umbrella','🌊':'water wave','🌫️':'fog','🍏':'green apple','🍎':'red apple','🍐':'pear','🍊':'tangerine','🍋':'lemon','🍌':'banana','🍉':'watermelon','🍇':'grapes','🍓':'strawberry','🍈':'melon','🍒':'cherries',
'🍑':'peach','🍍':'pineapple','🥝':'kiwi fruit','🥥':'coconut','🥑':'avocado','🍆':'eggplant','🍅':'tomato','🌶️':'hot pepper','🥒':'cucumber','🥬':'leafy green','🥦':'broccoli','🧄':'garlic','🧅':'onion','🥜':'peanuts','🌰':'chestnut','🍞':'bread','🥐':'croissant','🥖':'baguette bread','🥨':'pretzel','🥯':'bagel','🥞':'pancakes','🧇':'waffle','🧀':'cheese wedge','🍖':'meat on bone','🍗':'poultry leg','🥩':'cut of meat','🥓':'bacon','🍔':'hamburger','🍟':'french fries','🍕':'pizza','🌭':'hot dog',
'🥪':'sandwich','🌮':'taco','🌯':'burrito','🥙':'stuffed flatbread','🧆':'falafel','🥚':'egg','🍳':'cooking','🥘':'shallow pan of food','🍲':'pot of food','🥣':'bowl with spoon','🥗':'green salad','🍿':'popcorn','🧈':'butter','🧂':'salt','🥫':'canned food','🍱':'bento box','🍘':'rice cracker','🍙':'rice ball','🍚':'cooked rice','🍛':'curry rice','🍜':'steaming bowl','🍝':'spaghetti','🍠':'roasted sweet potato','🍢':'oden','🍣':'sushi','🍤':'fried shrimp','🍥':'fish cake with swirl','🍡':'dango','🍦':'soft ice cream',
'🍧':'shaved ice','🍨':'ice cream','🍩':'doughnut','🍪':'cookie','🎂':'birthday cake','🍰':'shortcake','🧁':'cupcake','🥧':'pie','🍫':'chocolate bar','🍬':'candy','🍭':'lollipop','🍮':'custard','🍯':'honey pot','🍼':'baby bottle','🥛':'glass of milk','☕':'hot beverage','🍵':'teacup without handle','🧃':'beverage box','🥤':'cup with straw','🍶':'sake','🍺':'beer mug','🍻':'clinking beer mugs','🥂':'clinking glasses','🍷':'wine glass','🥃':'tumbler glass','🍸':'cocktail glass','🍹':'tropical drink',
'🧉':'mate','🍾':'bottle with popping cork','🧊':'ice','🥄':'spoon','🍴':'fork and knife','🍽️':'fork and knife with plate','🥡':'takeout box','🥢':'chopsticks','⚽':'soccer ball','🏀':'basketball','🏈':'american football','⚾':'baseball','🥎':'softball','🎾':'tennis','🏐':'volleyball','🏉':'rugby football','🥏':'flying disc','🎱':'pool 8 ball','🪀':'yo-yo','🏓':'ping pong','🏸':'badminton','🏒':'ice hockey','🏑':'field hockey','🥍':'lacrosse','🏏':'cricket game','🥅':'goal net','⛳':'flag in hole',
'🪁':'kite','🏹':'bow and arrow','🎣':'fishing pole','🤿':'diving mask','🥊':'boxing glove','🥋':'martial arts uniform','🎽':'running shirt','🛹':'skateboard','🛷':'sled','⛸️':'ice skate','🥌':'curling stone','🎿':'skis','⛷️':'skier','🏂':'snowboarder','🏋️':'person lifting weights','🤼':'people wrestling','🤽':'person playing water polo','🤾':'person playing handball','🤺':'person fencing','🏇':'horse racing','🏌️':'person golfing','🏄':'person surfing','🚣':'person rowing boat','🏊':'person swimming',
'⛹️':'person bouncing ball','🚴':'person biking','🚵':'person mountain biking','🎯':'bullseye','🔮':'crystal ball','🧿':'nazar amulet','🎮':'video game','🕹️':'joystick','🎰':'slot machine','🎲':'game die','🧩':'puzzle piece','🧸':'teddy bear','🪅':'piñata','🪆':'nesting dolls','♠️':'spade suit','♥️':'heart suit','♦️':'diamond suit','♣️':'club suit','♟️':'chess pawn','🃏':'joker','🀄':'mahjong red dragon','🎴':'flower playing cards','🎭':'performing arts','🖼️':'framed picture','🎨':'artist palette',
'🧵':'thread','🧶':'yarn','🥼':'lab coat','🥽':'goggles','🥾':'hiking boot','🥿':'flat shoe','👟':'running shoe','👞':'man’s shoe','👠':'high-heeled shoe','👡':'woman’s sandal','👢':'woman’s boot','👑':'crown','👒':'woman’s hat','🎩':'top hat','🎓':'graduation cap','🧢':'billed cap','⛑️':'rescue worker’s helmet','📿':'prayer beads','💍':'ring','💎':'gem stone','🔇':'muted speaker','🔈':'speaker low volume','🔉':'speaker medium volume','🔊':'speaker high volume','📢':'loudspeaker','📣':'megaphone',
'📯':'postal horn','🔔':'bell','🔕':'bell with slash','🎼':'musical score','🎵':'musical note','🎶':'musical notes','🎙️':'studio microphone','🎚️':'level slider','🎛️':'control knobs','🎤':'microphone','🎧':'headphone','📻':'radio','🎷':'saxophone','🎸':'guitar','🎹':'musical keyboard','🎺':'trumpet','🎻':'violin','🪕':'banjo','🥁':'drum','📱':'mobile phone','📲':'mobile phone with arrow','☎️':'telephone','📞':'telephone receiver','📟':'pager','📠':'fax machine','🔋':'battery','🔌':'electric plug',
'💻':'laptop','🖥️':'desktop computer','🖨️':'printer','⌨️':'keyboard','🖱️':'computer mouse','🖲️':'trackball','💽':'computer disk','💾':'floppy disk','💿':'optical disk','📀':'dvd','🧮':'abacus','🎥':'movie camera','🎞️':'film frames','📽️':'film projector','🎬':'clapper board','📺':'television','📷':'camera','📸':'camera with flash','📹':'video camera','📼':'videocassette','🔍':'magnifying glass tilted left','🔎':'magnifying glass tilted right','🕯️':'candle','💡':'light bulb','🔦':'flashlight',
'🏮':'red paper lantern','🪔':'diya lamp','📔':'notebook with decorative cover','📕':'closed book','📖':'open book','📗':'green book','📘':'blue book','📙':'orange book','📚':'books','📓':'notebook','📒':'ledger','📃':'page with curl','📜':'scroll','📄':'page facing up','📰':'newspaper','🗞️':'rolled-up newspaper','📑':'bookmark tabs','🔖':'bookmark','🏷️':'label','💰':'money bag','🪙':'coin','💴':'yen banknote','💵':'dollar banknote','💶':'euro banknote','💷':'pound banknote','💸':'money with wings',
'💳':'credit card','🧾':'receipt','💹':'chart increasing with yen','✉️':'envelope','📧':'e-mail','📨':'incoming envelope','📩':'envelope with arrow','📤':'outbox tray','📥':'inbox tray','📦':'package','📫':'closed mailbox with raised flag','📪':'closed mailbox with lowered flag','📬':'open mailbox with raised flag','📭':'open mailbox with lowered flag','📮':'postbox','🗳️':'ballot box with ballot','✏️':'pencil','✒️':'black nib','🖋️':'fountain pen','🖊️':'pen','🖌️':'paintbrush','🖍️':'crayon',
'📝':'memo','💼':'briefcase','📁':'file folder','📂':'open file folder','🗂️':'card index dividers','📅':'calendar','📆':'tear-off calendar','🗒️':'spiral notepad','🗓️':'spiral calendar','📇':'card index','📈':'chart increasing','📉':'chart decreasing','📊':'bar chart','📋':'clipboard','📌':'pushpin','📍':'round pushpin','📎':'paperclip','🖇️':'linked paperclips','📏':'straight ruler','📐':'triangular ruler','✂️':'scissors','🗃️':'card file box','🗄️':'file cabinet','🗑️':'wastebasket','🔒':'locked',
'🔓':'unlocked','🔏':'locked with pen','🔐':'locked with key','🔑':'key','🗝️':'old key','🔨':'hammer','🪓':'axe','⛏️':'pick','⚒️':'hammer and pick','🛠️':'hammer and wrench','🗡️':'dagger','⚔️':'crossed swords','🔫':'water pistol','🛡️':'shield','🔧':'wrench','🔩':'nut and bolt','⚙️':'gear','🗜️':'clamp','⚖️':'balance scale','🦯':'white cane','🔗':'link','⛓️':'chains','🧰':'toolbox','🧲':'magnet','🧪':'test tube','🧫':'petri dish','🧬':'dna','🔬':'microscope','🔭':'telescope','📡':'satellite antenna',
'💉':'syringe','🩸':'drop of blood','💊':'pill','🩹':'adhesive bandage','🩺':'stethoscope','🌡️':'thermometer','🚽':'toilet','🚰':'potable water','🚿':'shower','🛁':'bathtub','🛀':'person taking bath','🧴':'lotion bottle','🧷':'safety pin','🧹':'broom','🧺':'basket','🧻':'roll of paper','🧼':'soap','🧽':'sponge','🧯':'fire extinguisher','🛒':'shopping cart','🚬':'cigarette','⚰️':'coffin','⚱️':'funeral urn','🗿':'moai','🚂':'locomotive','🚃':'railway car','🚄':'high-speed train','🚅':'bullet train',
'🚆':'train','🚇':'metro','🚈':'light rail','🚉':'station','🚊':'tram','🚝':'monorail','🚞':'mountain railway','🚋':'tram car','🚌':'bus','🚍':'oncoming bus','🚎':'trolleybus','🚐':'minibus','🚑':'ambulance','🚒':'fire engine','🚓':'police car','🚔':'oncoming police car','🚕':'taxi','🚖':'oncoming taxi','🚗':'automobile','🚘':'oncoming automobile','🚙':'sport utility vehicle','🚚':'delivery truck','🚛':'articulated lorry','🚜':'tractor','🏎️':'racing car','🏍️':'motorcycle','🛵':'motor scooter','🦽':'manual wheelchair',
'🦼':'motorized wheelchair','🛺':'auto rickshaw','🚲':'bicycle','🛴':'kick scooter','🛼':'roller skate','🚏':'bus stop','🛣️':'motorway','🛤️':'railway track','🛢️':'oil drum','⛽':'fuel pump','🚨':'police car light','🚥':'horizontal traffic light','🚦':'vertical traffic light','🛑':'stop sign','🚧':'construction','⚓':'anchor','⛵':'sailboat','🛶':'canoe','🚤':'speedboat','🛳️':'passenger ship','⛴️':'ferry','🚢':'ship','✈️':'airplane','🛩️':'small airplane','🛫':'airplane departure','🛬':'airplane arrival',
'🪂':'parachute','💺':'seat','🚁':'helicopter','🚟':'suspension railway','🚠':'mountain cableway','🚡':'aerial tramway','🛰️':'satellite','🚀':'rocket','🛸':'flying saucer','🛎️':'bellhop bell','🧳':'luggage','⌛':'hourglass done','⏳':'hourglass not done','⌚':'watch','⏰':'alarm clock','⏱️':'stopwatch','⏲️':'timer clock','🕰️':'mantelpiece clock','🕛':'twelve o’clock','🕧':'twelve-thirty','🕐':'one o’clock','🕜':'one-thirty','🕑':'two o’clock','🕝':'two-thirty','🕒':'three o’clock','🕞':'three-thirty',
'🕓':'four o’clock','🕟':'four-thirty','🕔':'five o’clock','🕠':'five-thirty','🕕':'six o’clock','🕡':'six-thirty','🕖':'seven o’clock','🕢':'seven-thirty','🕗':'eight o’clock','🕣':'eight-thirty','🕘':'nine o’clock','🕤':'nine-thirty','🕙':'ten o’clock','🕥':'ten-thirty','🕚':'eleven o’clock','🕦':'eleven-thirty','🌠':'shooting star','🌌':'milky way','🌪️':'tornado','🌀':'cyclone','🌂':'closed umbrella','⛱️':'umbrella on ground',
'💯':'hundred points'
};

// Initialize everything after DOM is ready.
// Identity is resolved entirely by the server from the Home Assistant
// ingress login (see the /admin HA-mapping section) — there's no manual
// picker anymore. If Home Assistant couldn't resolve a name, the
// identityGate stays visible with instructions instead of the chat.
document.addEventListener('DOMContentLoaded', function() {
    restoreSidebarState();

    if (window.AUTO_CHAT_USER) {
        currentUser = window.AUTO_CHAT_USER;
        const gate = document.getElementById('identityGate');
        if (gate) gate.classList.add('hidden');

        const usernameEl = document.getElementById('currentUsername');
        const avatarEl = document.getElementById('currentAvatar');
        if (usernameEl) usernameEl.textContent = currentUser;
        if (avatarEl) avatarEl.innerHTML = avatarInnerHtml(window.AUTO_CHAT_USER_AVATAR, currentUser);

        initializeChat();
    }
    // else: leave identityGate visible (server already rendered the right
    // message — "ask an admin" vs "open via Home Assistant").
});

// All other functions below...

// Home Assistant ingress serves this app under a dynamic prefix like
// /api/hassio_ingress/<token>/ instead of the domain root. socket.io's
// default path option ("/socket.io/") ignores that prefix, so the
// WebSocket handshake gets routed wrong and never reaches the server.
// Deriving the path from the current URL fixes it for both ingress and
// plain (non-ingress) access.
function getIngressBasePath() {
    const path = window.location.pathname;
    return path.endsWith('/') ? path : path.substring(0, path.lastIndexOf('/') + 1);
}

// Every other place in this app that needed to guarantee a genuinely
// fresh response — the script tag's own version, every fetch() call —
// works by making the URL different every single time, never by
// trusting reload/cache-control behavior alone, because Home
// Assistant's ingress layer has a well-documented history throughout
// this app's own life of not reliably honoring Cache-Control: no-store.
// location.reload() was the one place that principle never got
// applied: it reloads the *exact same* URL, so if anything along the
// way ever cached that response even once, reload has nothing to force
// a fresh fetch with — confirmed as the actual cause of a real report
// (avatars needing a second manual refresh after changing one) that
// only showed up in Firefox, not Chrome, consistent with browsers
// genuinely differing in how aggressively they fall back to caching
// when a proxy's headers can't be fully trusted. Navigating to a URL
// with a fresh, unique query param instead guarantees a genuinely new
// request regardless of any of that.
function forceFreshReload() {
    const url = new URL(location.href);
    url.searchParams.set('_', Date.now());
    location.href = url.toString();
}

// The server returns root-relative API paths ("/api/messages") and file
// URLs ("/uploads/x.png"). A root-relative path resolves from the domain
// root in the browser, not from the current ingress-prefixed page, so
// under Home Assistant ingress every fetch() and every <img>/<video>/<a>
// pointed at one of these would silently 404. These two helpers rewrite
// them to be relative to the current (possibly ingress-prefixed) page.
function apiUrl(path) {
    return getIngressBasePath() + path.replace(/^\//, '');
}

function resolveUrl(url) {
    if (!url || !url.startsWith('/')) return url;
    return getIngressBasePath() + url.slice(1);
}

// --- Sidebar collapse/expand ---
// Each sidebar's collapsed state is remembered independently in
// localStorage, so reloading (or reopening the ingress panel) doesn't
// snap it back open.
const SIDEBAR_CONFIG = {
    channel: { id: 'channelSidebar', toggleId: 'channelSidebarToggle', storageKey: 'channelSidebarCollapsed', backdropId: 'channelSidebarBackdrop' },
    members: { id: 'membersSidebar', toggleId: 'membersSidebarToggle', storageKey: 'membersSidebarCollapsed' }
};

function setSidebarCollapsed(which, collapsed) {
    const cfg = SIDEBAR_CONFIG[which];
    if (!cfg) return;
    const el = document.getElementById(cfg.id);
    const btn = document.getElementById(cfg.toggleId);
    if (el) el.classList.toggle('collapsed', collapsed);
    if (btn) {
        btn.classList.toggle('active', collapsed);
        btn.setAttribute('aria-pressed', String(!collapsed));
    }
    // Only the channel sidebar becomes a mobile overlay drawer (see the
    // <768px media query) — the backdrop dims the chat behind it and
    // gives a tap-outside-to-close target, same as any other overlay in
    // this app. It's invisible/inert at wider widths regardless.
    if (cfg.backdropId) {
        const backdrop = document.getElementById(cfg.backdropId);
        if (backdrop) backdrop.classList.toggle('hidden', collapsed);
    }
    try { localStorage.setItem(cfg.storageKey, collapsed ? '1' : '0'); } catch (e) {}
}

function restoreSidebarState() {
    Object.keys(SIDEBAR_CONFIG).forEach(which => {
        const cfg = SIDEBAR_CONFIG[which];
        let collapsed;
        try { collapsed = localStorage.getItem(cfg.storageKey); } catch (e) { collapsed = null; }
        if (collapsed === null) {
            // No explicit preference saved yet — default to collapsed on
            // phone-width screens so a first-time mobile visitor lands
            // on the actual chat, not a sidebar drawer covering it.
            // Unchanged (expanded) on desktop, matching prior behavior.
            collapsed = window.innerWidth <= 768;
        } else {
            collapsed = collapsed === '1';
        }
        setSidebarCollapsed(which, collapsed);
    });
}

function toggleChannelSidebar() {
    const el = document.getElementById(SIDEBAR_CONFIG.channel.id);
    if (!el) return;
    setSidebarCollapsed('channel', !el.classList.contains('collapsed'));
}

function toggleMembersSidebar() {
    const el = document.getElementById(SIDEBAR_CONFIG.members.id);
    if (!el) return;
    setSidebarCollapsed('members', !el.classList.contains('collapsed'));
}

function initializeChat() {
    const basePath = getIngressBasePath();
    socket = io(window.location.origin, {
        path: basePath + 'socket.io/'
    });

    // The names people can @mention are read straight from the member
    // list already rendered on the page — the same list the person sees
    // in the sidebar, so a mention always matches someone actually
    // visible as a member, not some other identity string they'd have
    // no way to know. Populated once at load, matching how the member
    // list itself doesn't live-update either.
    window.mentionableNames = Array.from(document.querySelectorAll('.member[data-user]'))
        .map(el => el.dataset.user)
        .filter(Boolean);

    // The server always renders the first channel as "active" in the
    // initial HTML. If a different channel was restored from storage,
    // fix the sidebar/header to match it before anything loads — 
    // otherwise the highlighted channel and the messages shown for it
    // disagree with each other.
    document.querySelectorAll('.channel').forEach(ch => {
        ch.classList.toggle('active', ch.dataset.channel === currentChannel);
    });
    const initialChannelEl = document.getElementById('currentChannel');
    const initialWelcomeEl = document.getElementById('welcomeChannel');
    const initialInputEl = document.getElementById('messageInput');
    if (initialChannelEl) initialChannelEl.textContent = currentChannel;
    if (initialWelcomeEl) initialWelcomeEl.textContent = currentChannel;
    if (initialInputEl) initialInputEl.placeholder = `Message #${currentChannel}`;
    
    socket.on('connect', function() {
        console.log('Connected to server');
        socket.emit('join', {room: currentChannel});
    });
    
    socket.on('new_message', function(data) {
        const container = document.getElementById('messagesContainer');

        // Looking at a window of older messages (after a jump): the newest
        // ones aren't loaded, so appending this would leave a gap. Count it
        // on the scroll-to-bottom button instead, which loads the newest
        // page. Your own message takes you there, so you see it sent.
        if (historyLoadState.hasNewer && data.channel === currentChannel) {
            if (data.sender_id && data.sender_id === window.AUTO_CHAT_USER_ID) {
                switchChannel(currentChannel);
            } else {
                unseenMessageCount++;
                updateScrollToBottomBadge();
                updateScrollToBottomButton();
            }
            return;
        }

        const wasNearBottom = isNearBottom(container);

        addMessage(data);

        // The client is only ever joined to the room for whichever
        // channel is currently open (see on_join() server-side), so
        // this only ever fires for the active channel — a mention in a
        // channel you're not currently viewing won't update its badge
        // live this way, only on the next switch to it or page reload.
        // Marking the active channel read again here stops a live
        // mention in the channel you're already looking at from
        // leaving a stale badge behind.
        if (data.channel === currentChannel) {
            markChannelRead(data.channel);
        }

        if (wasNearBottom) {
            // scrollToBottomRobust(), not the plain scrollToBottom() —
            // this message might contain a file attachment, a GIF, or a
            // custom emoji, all of which are <img> tags that load
            // asynchronously and can grow the page after this point.
            // The plain version would set scrollTop against the height
            // as it is *right now*, landing short once that image
            // actually finishes loading in — the same bug class already
            // fixed for opening a channel, just at a different trigger.
            // Reusing the same function rather than duplicating its
            // logic a third time; its "was already at the bottom"
            // premise for the settling window holds exactly as well
            // here, since this branch itself only runs when that was
            // already true at the moment this message arrived.
            scrollToBottomRobust();
        } else {
            unseenMessageCount++;
            updateScrollToBottomBadge();
            updateScrollToBottomButton();
        }
        
        if (data.type === 'image' || data.type === 'gif' || (data.file && data.file.mime_type && data.file.mime_type.startsWith('image/'))) {
            addToSharedMedia(resolveUrl(data.file.url));
        }
    });
    
    socket.on('reaction_updated', function(data) {
        keepBottomInView(() => updateReaction(data.message_id, data.emoji, data.user, data.added));
    });

    socket.on('poll_updated', function(data) {
        keepBottomInView(() => updatePollVotes(data.message_id, data.votes));
    });

    socket.on('message_deleted', function(data) {
        removeMessageFromDom(data.message_id);
    });

    // A message moved out of the channel someone's currently viewing —
    // same removal as an outright delete, just for a different reason.
    // Only ever arrives for people actually in the source channel's
    // room (see on_join() server-side), so no currentChannel check is
    // needed here any more than message_deleted needs one.
    socket.on('message_removed', function(data) {
        removeMessageFromDom(data.message_id);
    });

    // A message moved into the channel someone's currently viewing.
    // Inserted at its correct chronological spot (see addMessage()'s
    // 'sorted' mode) rather than assumed to be the newest thing in the
    // channel, since a moved message can be older than what's already
    // on screen.
    socket.on('message_moved_in', function(data) {
        const container = document.getElementById('messagesContainer');
        // Outside the run of messages that's loaded (newer than the last
        // one while looking at older messages after a jump, or older than
        // the first while there's older history not yet loaded): inserting
        // it would leave a gap. It'll be there when that part loads.
        if (data.channel === currentChannel && isOutsideLoadedRange(data)) return;
        const wasNearBottom = isNearBottom(container);

        addMessage(data, 'sorted');

        if (data.channel === currentChannel) {
            markChannelRead(data.channel);
        }
        if (wasNearBottom) {
            scrollToBottomRobust();
        } else {
            unseenMessageCount++;
            updateScrollToBottomBadge();
            updateScrollToBottomButton();
        }
    });

    // Pinning/unpinning is a global, shared state (not per-person the
    // way a reaction is) — arrives for everyone in the channel,
    // including whoever just did the pinning themselves, so there's a
    // single code path that keeps every client's view (and the Pinned
    // Messages panel, if open) in sync rather than the pinner's own
    // client updating itself optimistically and everyone else waiting
    // for this event.
    socket.on('message_pinned', function(data) {
        keepBottomInView(() => setMessagePinnedState(data.message_id, true));
    });
    socket.on('message_unpinned', function(data) {
        keepBottomInView(() => setMessagePinnedState(data.message_id, false));
    });

    // The server only ever broadcasts these to whichever channel room
    // was named (include_self=False, so never back to the person who's
    // actually typing) — this client only ever receives one for the
    // channel it's currently joined to, which is exactly why
    // handleTypingEvent() doesn't need to check data.channel itself.
    socket.on('typing', function(data) {
        handleTypingEvent(data, true);
    });
    socket.on('stop_typing', function(data) {
        handleTypingEvent(data, false);
    });

    // Arrives for everyone in the channel, including the editor's own
    // other tabs/devices — nothing here assumes it was *this* client
    // that made the edit, so the same handling rebuilds the display
    // view whether this particular client was sitting on the composer
    // view, mid-edit itself, or hadn't touched this message at all.
    socket.on('message_edited', function(data) {
        keepBottomInView(() => applyMessageEdit(data));
    });

    function applyMessageEdit(data) {
        const messageDiv = document.querySelector(`.message[data-id="${data.message_id}"]`);
        if (!messageDiv) return;
        messageDiv.dataset.rawContent = data.content;

        const newTextEl = document.createElement('div');
        newTextEl.className = 'message-text';
        newTextEl.innerHTML = renderMessageText(data.content);
        const editContainer = messageDiv.querySelector('.message-edit-container');
        const existingTextEl = messageDiv.querySelector('.message-text');
        if (editContainer) {
            editContainer.replaceWith(newTextEl);
        } else if (existingTextEl) {
            existingTextEl.replaceWith(newTextEl);
        }

        // The old preview (if any) was already invalidated server-side
        // by edit_message() clearing the stored link_preview column —
        // queue_link_preview() will emit its own separate
        // link_preview_ready event afterward if the new content
        // actually has a link to preview.
        const oldPreview = messageDiv.querySelector('.link-preview-card');
        if (oldPreview) oldPreview.remove();

        // Added once, next to the timestamp — not re-added on a second
        // edit of the same message.
        const header = messageDiv.querySelector('.message-header');
        if (header && !header.querySelector('.message-edited-label')) {
            const label = document.createElement('span');
            label.className = 'message-edited-label';
            label.textContent = '(edited)';
            header.appendChild(label);
        }
    }

    // Arrives some time after the message itself already did — see
    // queue_link_preview() server-side, which runs as a background
    // task specifically so posting a message never has to wait on some
    // external site responding. Patches the preview onto a message
    // that's already fully rendered and on-screen; a no-op if that
    // message isn't currently loaded (scrolled out of the most recent
    // page, or the person switched to a different channel since).
    socket.on('link_preview_ready', function(data) {
        const messageDiv = document.querySelector(`.message[data-id="${data.message_id}"]`);
        if (!messageDiv) return;
        const content = messageDiv.querySelector('.message-content');
        if (!content || content.querySelector('.link-preview-card')) return;

        // This can arrive well after the message itself first appeared
        // — the actual preview fetch happens as a background task
        // server-side — so whether the view was sitting at the bottom
        // has to be captured fresh, right here, the same as any other
        // live content change.
        const container = document.getElementById('messagesContainer');
        const wasNearBottom = isNearBottom(container);

        // Inserted immediately before any reactions row specifically
        // (rather than just appended to the very end) so the result
        // matches the same ordering a freshly-loaded copy of this same
        // message would have — contentHtml, then the preview, then
        // reactions. Without this, reacting to a message before its
        // preview happens to arrive would otherwise leave the preview
        // stuck below the reactions instead of above them.
        const reactionsEl = content.querySelector('.message-reactions');
        const previewHtml = buildLinkPreviewHtml(data.preview);
        if (reactionsEl) {
            reactionsEl.insertAdjacentHTML('beforebegin', previewHtml);
        } else {
            content.insertAdjacentHTML('beforeend', previewHtml);
        }

        // scrollToBottomRobust(), not a plain scroll — a preview card
        // can include its own thumbnail image, which loads
        // asynchronously same as any other image and can grow the page
        // further still after this point. This was previously the one
        // case with no re-scroll at all, not just one that didn't
        // account for a late-loading image within it — a card with a
        // thumbnail, title, and description showing up with nobody
        // ever scrolled down to it was the most direct version of this
        // whole bug class yet.
        if (wasNearBottom) {
            scrollToBottomRobust();
        }
    });


    // If something goes wrong server-side while handling an event (a
    // failed send, a bad reaction, etc.), this is what used to fail
    // completely silently — now at least tell the person something broke.
    socket.on('server_error', function(data) {
        alert(data.message || 'Something went wrong. Check the app log for details.');
    });
    
    // Same reasoning as loadUpcomingEvents()'s fetch below: the server
    // already sends Cache-Control: no-store, but Home Assistant's
    // ingress iframe layer has a known history of not reliably honoring
    // that for in-page fetches. This is exactly the request that
    // decides what avatars show up in the message list on first load —
    // a stale cached response here looks exactly like "avatars don't
    // load until I refresh", which is precisely what was reported. The
    // timestamp query param alone is what actually does the work here —
    // it makes every request URL unique, so there's simply nothing for
    // any cache in that path to match against regardless of whether
    // it's honoring headers correctly. An earlier version of this fix
    // also added the fetch-level `cache: 'no-store'` option on top,
    // which turned out to make things worse rather than better —
    // avatars and the calendar stopped loading outright rather than
    // just being stale, on at least one real session. Removed again;
    // the URL uniqueness alone is the part actually doing anything.
    fetch(apiUrl(`/api/messages?channel=${currentChannel}&_=${Date.now()}`))
        .then(r => r.json())
        .then(messages => {
            messages.forEach(msg => addMessage(msg));
            // Establishes where "load older" should start from for this
            // first channel view — switchChannel() does the equivalent
            // for every channel switched to afterward.
            historyLoadState = {
                loading: false,
                hasMore: messages.length === HISTORY_PAGE_SIZE,
                oldestId: messages.length > 0 ? messages[0].id : null,
            };
            scrollToBottomRobust();
        })
        .catch(err => {
            // Previously silent — a failed fetch here (network blip,
            // server hiccup) looked exactly like an empty channel, with
            // no indication anything had gone wrong.
            console.error('Failed to load message history:', err);
            const container = document.getElementById('messagesContainer');
            if (container) {
                container.innerHTML = '<div class="welcome-message"><h1>Couldn\'t load messages</h1><p>Check your connection and try reloading.</p></div>';
            }
        });
    
    fetch(apiUrl(`/api/emojis?_=${Date.now()}`))
        .then(r => r.json())
        .then(emojis => {
            customEmojis = emojis;
        });

    loadUpcomingEvents();

    // The channel shown by default at page load never goes through
    // switchChannel() (which is what normally marks a channel read) —
    // it's just already there in the initial HTML. Marking it read here
    // covers that one case switchChannel() can't.
    markChannelRead(currentChannel);
    refreshChannelIndicators();
    // The only other trigger for this is switching channels — someone
    // who just stays put in one channel the whole time would otherwise
    // never see a badge for another channel light up until they
    // happened to navigate or reload. A light poll closes that gap
    // without needing a live per-user push channel just for this.
    setInterval(refreshChannelIndicators, 30000);
    
    const input = document.getElementById('messageInput');
    if (input) {
        input.addEventListener('keypress', function(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                // The mention picker being open takes priority over
                // sending — Enter here means "pick the highlighted
                // match", the same as Tab does, not "send the message
                // with a half-typed @name still in it".
                if (mentionPickerState) {
                    e.preventDefault();
                    selectMentionMatch(mentionPickerState.matches[mentionPickerState.selectedIndex]);
                    return;
                }
                e.preventDefault();
                sendMessageClick();
            }
            // Enter alone still sends (preventDefault stops the newline
            // that a textarea would otherwise insert). Shift+Enter falls
            // through untouched — the browser's own default behavior for
            // Enter in a textarea is exactly "insert a newline", which is
            // what's wanted here, so there's nothing to add for that case.
        });
        // keydown, not keypress, for these — keypress doesn't reliably
        // fire for non-printable keys like the arrows or Escape across
        // browsers, only for character-producing ones.
        input.addEventListener('keydown', function(e) {
            if (!mentionPickerState) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                mentionPickerState.selectedIndex = (mentionPickerState.selectedIndex + 1) % mentionPickerState.matches.length;
                renderMentionPicker();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                mentionPickerState.selectedIndex = (mentionPickerState.selectedIndex - 1 + mentionPickerState.matches.length) % mentionPickerState.matches.length;
                renderMentionPicker();
            } else if (e.key === 'Tab') {
                e.preventDefault();
                selectMentionMatch(mentionPickerState.matches[mentionPickerState.selectedIndex]);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeMentionPicker();
            }
        });
        input.addEventListener('input', () => {
            autoResizeMessageInput(input);
            checkMentionTrigger(input);
            saveDraft(currentChannel, input.value);
            // Whitespace-only input (someone hit space/enter then
            // erased it, or the composer just got cleared) doesn't
            // count as "typing" — matches the same trim() send_message
            // already applies before deciding there's content worth
            // sending.
            if (input.value.trim()) {
                notifyTypingStarted();
            } else {
                notifyTypingStopped();
            }
        });
        // Clicking away from the input (without picking a match) should
        // close the picker rather than leave it stuck open pointing at
        // a cursor position that no longer means anything.
        input.addEventListener('blur', () => {
            // A timeout, not an immediate close: a click on a picker
            // item fires this blur event first, and closing right away
            // would remove the item from the DOM before its own click
            // handler gets a chance to run.
            setTimeout(closeMentionPicker, 150);
        });
        // Emoji and @mention picks set the value directly, without an
        // 'input' event, so catch those on the way out too.
        window.addEventListener('pagehide', () => saveDraft(currentChannel, input.value));
        restoreDraft(currentChannel);
    }
    
    document.querySelectorAll('.channel').forEach(ch => {
        ch.addEventListener('click', function() {
            switchChannel(this.dataset.channel);
        });
    });
    
    initVoiceRecording();
    initFileDragAndDrop();
    listenForHomeAssistantRoute();

    currentEmojiCategory = 'people';
    loadEmojiCategory('people');

    const emojiSearchInput = document.getElementById('emojiSearch');
    if (emojiSearchInput) {
        emojiSearchInput.addEventListener('input', () => searchEmojis(emojiSearchInput.value));
    }
}

// Grows the message box to fit multi-line content (up to the CSS
// max-height, past which it scrolls instead) and shrinks it back down
// again as lines are removed — resetting to 'auto' first is what makes
// the shrink direction work at all, since scrollHeight alone only ever
// reports how tall the content currently needs to be, not how much
// smaller the box could become.
function autoResizeMessageInput(input) {
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
}

// Unsent composer text, per channel. Keyed by user id because a shared
// family tablet shares one localStorage across everyone who signs in on it.
function draftsStorageKey() {
    return `composerDrafts:${window.AUTO_CHAT_USER_ID || ''}`;
}

function loadDrafts() {
    try {
        return JSON.parse(localStorage.getItem(draftsStorageKey()) || '{}') || {};
    } catch (e) {
        return {};
    }
}

function saveDraft(channel, text) {
    if (!channel) return;
    const drafts = loadDrafts();
    if (text && text.trim()) {
        drafts[channel] = text;
    } else {
        delete drafts[channel];
    }
    try { localStorage.setItem(draftsStorageKey(), JSON.stringify(drafts)); } catch (e) {}
}

function restoreDraft(channel) {
    const input = document.getElementById('messageInput');
    if (!input) return;
    input.value = loadDrafts()[channel] || '';
    autoResizeMessageInput(input);
}

// null when no reply is active, otherwise { id, sender, summary } —
// read by sendMessage() to attach reply_to_id to the outgoing socket
// payload, and cleared once that send actually goes out.
let replyContext = null;

function startReply(id) {
    const msgDiv = document.querySelector(`.message[data-id="${id}"]`);
    if (!msgDiv) return;
    replyContext = { id: Number(id), sender: msgDiv.dataset.sender, summary: msgDiv.dataset.replySummary };
    renderReplyPreview();
    const input = document.getElementById('messageInput');
    if (input) input.focus();
}

function cancelReply() {
    replyContext = null;
    renderReplyPreview();
}

function startEdit(id) {
    const msgDiv = document.querySelector(`.message[data-id="${id}"]`);
    if (!msgDiv) return;
    const textEl = msgDiv.querySelector('.message-text');
    // Already mid-edit (a stray double-invocation) or this message has
    // no editable text element at all (shouldn't happen given the edit
    // button itself is only ever rendered for a text message, but this
    // guard costs nothing) — nothing to do either way.
    if (!textEl || msgDiv.querySelector('.message-edit-container')) return;

    const rawContent = msgDiv.dataset.rawContent || '';
    const editContainer = document.createElement('div');
    editContainer.className = 'message-edit-container';
    editContainer.innerHTML = `
        <textarea class="message-edit-textarea">${escapeHtml(rawContent)}</textarea>
        <div class="message-edit-hint">escape to <a onclick="cancelEdit(${id})">cancel</a> &middot; enter to <a onclick="saveEdit(${id})">save</a></div>
    `;
    textEl.replaceWith(editContainer);

    const textarea = editContainer.querySelector('textarea');
    const autoGrow = () => {
        textarea.style.height = 'auto';
        textarea.style.height = textarea.scrollHeight + 'px';
    };
    autoGrow();
    textarea.addEventListener('input', autoGrow);
    textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            saveEdit(id);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelEdit(id);
        }
    });
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function cancelEdit(id) {
    const msgDiv = document.querySelector(`.message[data-id="${id}"]`);
    if (!msgDiv) return;
    const editContainer = msgDiv.querySelector('.message-edit-container');
    if (!editContainer) return;
    const textEl = document.createElement('div');
    textEl.className = 'message-text';
    textEl.innerHTML = renderMessageText(msgDiv.dataset.rawContent || '');
    editContainer.replaceWith(textEl);
}

function saveEdit(id) {
    const msgDiv = document.querySelector(`.message[data-id="${id}"]`);
    if (!msgDiv) return;
    const textarea = msgDiv.querySelector('.message-edit-textarea');
    if (!textarea) return;
    const newContent = textarea.value.trim();
    // Matches the server's own rejection (see handle_edit_message) —
    // caught here too so an accidental empty save doesn't even round-
    // trip to the server before coming back as an error.
    if (!newContent) return;
    // No actual change — just close back to the display view rather
    // than sending an edit that wouldn't change anything.
    if (newContent === msgDiv.dataset.rawContent) {
        cancelEdit(id);
        return;
    }
    socket.emit('edit_message', { message_id: Number(id), content: newContent });
}

function renderReplyPreview() {
    const bar = document.getElementById('replyPreviewBar');
    const senderEl = document.getElementById('replyPreviewSender');
    const textEl = document.getElementById('replyPreviewText');
    if (!bar || !senderEl || !textEl) return;
    if (!replyContext) {
        bar.classList.add('hidden');
        return;
    }
    senderEl.textContent = replyContext.sender;
    textEl.textContent = replyContext.summary;
    bar.classList.remove('hidden');
}

// Clicking a reply's quoted preview jumps to the original — delegated
// (rather than an inline onclick on every quote block) for the same
// reason .reaction pills already are: quote blocks come and go with
// every message rendered, a single document-level listener doesn't need
// re-attaching each time. jumpToMessage() loads older history first if
// the original is further back than what's on screen.
document.addEventListener('click', (e) => {
    const quote = e.target.closest('.message-reply-quote');
    if (!quote || !quote.dataset.jumpTo) return;
    jumpToMessage(currentChannel, Number(quote.dataset.jumpTo));
});

// Opens the full-size viewer for a message's inline image, or a shared-
// media grid thumbnail — both stash the (already safeUrl()-checked) URL
// in a data-* attribute rather than an inline onclick, see the comment
// where message-image is built in addMessage() for why.
document.addEventListener('click', (e) => {
    const img = e.target.closest('.message-image, .media-item');
    if (!img || !img.dataset.imageUrl) return;
    openImageViewer(img.dataset.imageUrl);
});

// Reply/react/edit/delete were only ever reachable via :hover — on a
// touch device, with no hover state at all, they used to just be shown
// permanently instead, which meant they sat on top of every message's
// content at all times rather than only when actually wanted. This
// reveals them with a tap instead — tapping a message opens its own
// action bar (closing whichever other one was open, only one shown at
// a time), and tapping anywhere else closes it again. Delegated at the
// document level for the same reason the reply-quote handler above is:
// messages come and go constantly as history loads and new ones
// arrive, so a single listener here covers all of them without needing
// to re-attach anything each time one's rendered.
//
// The .closest() checks below are what keep this from swallowing every
// other tap target a message can contain — an image, a file download
// link, a reaction pill, a reply quote, or the action buttons
// themselves all already have their own specific behavior on tap, and
// none of them should also toggle the action bar as a side effect.
// (A link inside the message text, and a link preview card, both
// already stop their own click from bubbling this far at all — see
// linkifyText() and buildLinkPreviewHtml() — so they don't need to be
// listed here too, but are included anyway as a harmless, no-cost
// safety net in case that ever changes.)
document.addEventListener('click', (e) => {
    const openMessage = document.querySelector('.message.actions-open');

    const messageEl = e.target.closest('.message');
    const hitExcludedTarget = e.target.closest(
        '.message-actions, .message-image, .file-attachment, .reaction, ' +
        '.message-reply-quote, .link-preview-card, a, .poll-option, audio, .voice-message, ' +
        '.message-author, .message-avatar'
    );

    if (messageEl && !hitExcludedTarget) {
        const alreadyOpen = messageEl.classList.contains('actions-open');
        if (openMessage && openMessage !== messageEl) {
            openMessage.classList.remove('actions-open');
        }
        messageEl.classList.toggle('actions-open', !alreadyOpen);
        return;
    }

    // Landed on an excluded target within the currently-open message
    // (a reaction pill, the action buttons, etc.) — that target's own
    // handler is responsible for whatever happens next; the open bar
    // is deliberately left alone rather than closed out from under it.
    if (messageEl && messageEl === openMessage) return;

    // Anywhere else entirely — a tap on blank space, a different
    // message's excluded target, or outside the message list — closes
    // whatever was open.
    if (openMessage) openMessage.classList.remove('actions-open');
});

// null when no @mention is actively being typed, otherwise
// { triggerStart, matches, selectedIndex } — triggerStart is the index
// of the '@' itself, so the whole "@partial" can be sliced out and
// replaced in one go once a match is picked.
let mentionPickerState = null;

function checkMentionTrigger(input) {
    const cursorPos = input.selectionStart;
    const textBeforeCursor = input.value.slice(0, cursorPos);
    const atIndex = textBeforeCursor.lastIndexOf('@');

    if (atIndex === -1) {
        closeMentionPicker();
        return;
    }

    const partial = textBeforeCursor.slice(atIndex + 1);
    if (/\s/.test(partial)) {
        // Whitespace between the @ and the cursor means the cursor has
        // moved past whatever mention (if any) was being typed there.
        closeMentionPicker();
        return;
    }

    const charBeforeAt = atIndex > 0 ? textBeforeCursor[atIndex - 1] : '';
    if (charBeforeAt && !/\s/.test(charBeforeAt)) {
        // The @ isn't at a word boundary — "email@domain" mid-word,
        // not the start of a mention.
        closeMentionPicker();
        return;
    }

    if (!window.mentionableNames || window.mentionableNames.length === 0) {
        closeMentionPicker();
        return;
    }

    const partialLower = partial.toLowerCase();
    const matches = window.mentionableNames
        .filter(name => name.toLowerCase().startsWith(partialLower))
        .slice(0, 8);

    if (matches.length === 0) {
        closeMentionPicker();
        return;
    }

    // Reuse the existing state object across keystrokes rather than
    // replacing it outright, so a previously-navigated selectedIndex
    // doesn't just reset to 0 on every single character typed —
    // clamped afterward in case the new, narrower match list is
    // shorter than the old selected index.
    if (!mentionPickerState) mentionPickerState = { triggerStart: atIndex, matches: [], selectedIndex: 0 };
    mentionPickerState.triggerStart = atIndex;
    mentionPickerState.matches = matches;
    mentionPickerState.selectedIndex = Math.min(mentionPickerState.selectedIndex, matches.length - 1);
    renderMentionPicker();
}

function renderMentionPicker() {
    const picker = document.getElementById('mentionPicker');
    if (!picker || !mentionPickerState) return;

    picker.innerHTML = mentionPickerState.matches.map((name, i) =>
        `<div class="mention-picker-item${i === mentionPickerState.selectedIndex ? ' selected' : ''}" data-index="${i}">${escapeHtml(name)}</div>`
    ).join('');
    picker.classList.remove('hidden');

    picker.querySelectorAll('.mention-picker-item').forEach(el => {
        // mousedown rather than click, with preventDefault — this stops
        // the browser's default "clicking an element moves focus to
        // it" behavior, which means the textarea never actually loses
        // focus when picking a match with the mouse. That sidesteps
        // the close-on-blur handler entirely for the common case,
        // rather than racing against its setTimeout.
        el.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const idx = parseInt(el.dataset.index, 10);
            selectMentionMatch(mentionPickerState.matches[idx]);
        });
    });
}

function selectMentionMatch(name) {
    if (!mentionPickerState || !name) return;
    const input = document.getElementById('messageInput');
    if (!input) return;

    const cursorPos = input.selectionStart;
    const before = input.value.slice(0, mentionPickerState.triggerStart);
    const after = input.value.slice(cursorPos);
    // Only add a trailing space if there isn't one there already —
    // picking a mention mid-sentence (where a space already follows the
    // cursor, from whatever came after the partial mention) would
    // otherwise leave a double space behind.
    const insertion = `@${name}` + (after.startsWith(' ') ? '' : ' ');

    input.value = before + insertion + after;
    const newCursorPos = before.length + insertion.length;
    input.setSelectionRange(newCursorPos, newCursorPos);
    input.focus();

    closeMentionPicker();
    autoResizeMessageInput(input);
}

function closeMentionPicker() {
    if (!mentionPickerState) return;
    mentionPickerState = null;
    const picker = document.getElementById('mentionPicker');
    if (picker) {
        picker.classList.add('hidden');
        picker.innerHTML = '';
    }
}

function sendMessageClick() {
    const input = document.getElementById('messageInput');
    if (!input) return;
    
    const content = input.value.trim();
    
    if (content || selectedFile) {
        sendMessage(content);
        input.value = '';
        input.style.height = 'auto';
        saveDraft(currentChannel, '');
    }
}

function sendMessage(content) {
    const msgData = {
        sender: currentUser,
        content: content,
        channel: currentChannel,
        type: 'text'
    };

    if (selectedFile) {
        msgData.file = selectedFile;
        msgData.type = selectedFile.mime_type.startsWith('image/') ? 'image' :
                       selectedFile.mime_type.startsWith('video/') ? 'video' : 'file';
        selectedFile = null;
        closeFileModal();
    }

    // Covers both the plain-text and the file/caption send paths, since
    // both funnel through here — a reply can carry an attachment too.
    if (replyContext) {
        msgData.reply_to_id = replyContext.id;
        cancelReply();
    }

    // Otherwise everyone else would keep seeing "so-and-so is typing"
    // for up to TYPING_STOP_DELAY_MS after the message they were typing
    // has already arrived and been read.
    notifyTypingStopped();

    socket.emit('send_message', msgData);
}

// Called on every composer keystroke (see the 'input' listener in
// initializeChat()). Only actually emits 'typing' on the first
// keystroke of a burst — amTyping is what keeps a long sentence from
// re-emitting on every character — and otherwise just keeps pushing the
// "consider this stopped" timeout further out.
function notifyTypingStarted() {
    if (!socket || !currentChannel) return;
    if (!amTyping) {
        amTyping = true;
        socket.emit('typing', { channel: currentChannel });
    }
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(notifyTypingStopped, TYPING_STOP_DELAY_MS);
}

// Fires either on its own (TYPING_STOP_DELAY_MS after the last
// keystroke — a person who just stops typing without sending anything),
// or explicitly from sendMessage()/switchChannel(), which both need the
// stop notification to go out immediately rather than waiting out the
// timer.
function notifyTypingStopped() {
    clearTimeout(typingStopTimer);
    typingStopTimer = null;
    if (amTyping) {
        if (socket && currentChannel) socket.emit('stop_typing', { channel: currentChannel });
        amTyping = false;
    }
}

// Shared by the 'typing'/'stop_typing' socket listeners (see
// initializeChat()) — isTyping distinguishes which one fired.
function handleTypingEvent(data, isTyping) {
    if (!data || !data.sender_id) return;
    // Belt-and-suspenders alongside the server's own include_self=False
    // — this client should never receive its own typing ping back, but
    // showing yourself as typing to yourself would be a visible bug if
    // that assumption were ever wrong.
    if (data.sender_id === window.AUTO_CHAT_USER_ID) return;

    if (typingUsers[data.sender_id]) {
        clearTimeout(typingUsers[data.sender_id].timeout);
        delete typingUsers[data.sender_id];
    }
    if (isTyping) {
        // Auto-expires this person's indicator if their own stop_typing
        // is ever lost (a dropped connection, a closed tab) — the extra
        // slack past TYPING_STOP_DELAY_MS accounts for normal network
        // delay on top of however long they'd already been idle before
        // their client decided to send stop_typing in the first place.
        const timeout = setTimeout(() => {
            delete typingUsers[data.sender_id];
            renderTypingIndicator();
        }, TYPING_STOP_DELAY_MS + 2000);
        typingUsers[data.sender_id] = { name: data.sender || 'Someone', timeout };
    }
    renderTypingIndicator();
}

function renderTypingIndicator() {
    const el = document.getElementById('typingIndicator');
    const nameEl = document.getElementById('typingUser');
    const verbEl = document.getElementById('typingVerb');
    if (!el || !nameEl || !verbEl) return;

    const names = Object.values(typingUsers).map(u => u.name);
    if (names.length === 0) {
        el.classList.add('hidden');
        return;
    }
    // 2+ people deliberately doesn't list every name — with a full
    // family in a channel that's more likely to turn into a long,
    // constantly-reflowing sentence than something actually useful to
    // read at a glance.
    nameEl.textContent = names.length === 1 ? names[0] : 'Multiple people';
    verbEl.textContent = names.length === 1 ? 'is' : 'are';
    el.classList.remove('hidden');
}

// Called from switchChannel() right before it leaves the old channel's
// room — every entry here belongs to that room specifically (see the
// typingUsers declaration above), so none of it is still meaningful
// once that room's left, and the local "am I typing" state shouldn't
// silently carry over into whatever channel is opened next either.
function clearTypingIndicatorState() {
    Object.values(typingUsers).forEach(u => clearTimeout(u.timeout));
    typingUsers = {};
    notifyTypingStopped();
    renderTypingIndicator();
}

// Per-channel state for "load older history on scroll up" — reset
// whenever the active channel changes (see switchChannel() and
// initializeChat()), since a fresh channel starts back at "we've only
// loaded the most recent page, there might be more above it".
// oldestId is always taken from whatever the most-recently-loaded
// page's own first message was — every page /api/messages returns
// comes back oldest-first (see get_messages() server-side), so that's
// reliably the oldest message currently in the DOM.
const HISTORY_PAGE_SIZE = 100; // must match get_messages()'s own default limit server-side
const JUMP_WINDOW_MESSAGES = 30; // must match JUMP_WINDOW_MESSAGES server-side
let historyLoadState = { loading: false, hasMore: true, oldestId: null };

function showHistoryLoadingIndicator(show) {
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    let indicator = document.getElementById('historyLoadingIndicator');
    if (show) {
        if (!indicator) {
            indicator = document.createElement('div');
            indicator.id = 'historyLoadingIndicator';
            indicator.className = 'history-loading-indicator';
            indicator.textContent = 'Loading older messages…';
            container.insertBefore(indicator, container.firstChild);
        }
    } else if (indicator) {
        indicator.remove();
    }
}

// Triggered by scrolling near the top of the message list (see the
// scroll listener further down) — fetches the next page of messages
// older than whatever's currently the oldest loaded, and prepends them
// without visibly jumping the scroll position.
function loadOlderMessages() {
    if (historyLoadState.loading || !historyLoadState.hasMore || historyLoadState.oldestId === null) return;
    historyLoadState.loading = true;
    showHistoryLoadingIndicator(true);
    const seq = channelSwitchSeq;

    fetch(apiUrl(`/api/messages?channel=${currentChannel}&before_id=${historyLoadState.oldestId}&_=${Date.now()}`))
        .then(r => r.json())
        .then(messages => {
            // The channel was switched or reloaded (say, by a jump) while
            // this was loading: these belong to what was there before.
            if (seq !== channelSwitchSeq) return;
            // Removed here, before any prepending — not in .finally(),
            // since .finally() runs after this .then() body, which would
            // leave the indicator sitting at the top *during* the prepend
            // loop below and end up wedged between the new messages and
            // the old ones instead of being cleanly gone first.
            showHistoryLoadingIndicator(false);
            historyLoadState.hasMore = messages.length === HISTORY_PAGE_SIZE;

            const container = document.getElementById('messagesContainer');
            if (messages.length > 0 && container) {
                const previousScrollHeight = container.scrollHeight;
                const previousScrollTop = container.scrollTop;
                historyLoadState.oldestId = messages[0].id;

                // The batch itself is oldest-first, but has to be walked
                // backwards here — prepending one at a time, each new
                // message goes at the very top, so inserting the batch's
                // newest member first and its oldest member last is the
                // only order that leaves the finished batch itself
                // correctly oldest-to-newest once every insert is done.
                for (let i = messages.length - 1; i >= 0; i--) {
                    addMessage(messages[i], 'prepend');
                }

                // Date dividers for the whole now-taller container are
                // recomputed here, before scroll height is measured just
                // below — inserting or removing dividers changes that
                // height too, and needs to be accounted for by the same
                // scroll-position correction as the prepended messages
                // themselves, not applied separately afterward.
                refreshDateDividers(container);

                // Prepending content above the visible area pushes
                // everything else down by the same amount — scrollTop
                // would stay numerically the same but now point at a
                // completely different spot in the now-taller content,
                // which from the person's perspective looks like the
                // view suddenly jumping. Growing scrollTop by exactly how
                // much scrollHeight grew keeps them looking at the same
                // message they were already looking at.
                const newScrollHeight = container.scrollHeight;
                container.scrollTop = previousScrollTop + (newScrollHeight - previousScrollHeight);
            }
        })
        .catch(err => {
            console.error('Failed to load older messages:', err);
            showHistoryLoadingIndicator(false);
        })
        .finally(() => {
            if (seq === channelSwitchSeq) historyLoadState.loading = false;
        });
}

// The other direction, used only after a jump to an older message: the
// view is a window that doesn't reach the newest message yet
// (historyLoadState.hasNewer), and scrolling down near its end loads the
// next page of newer messages. A short page means it's caught up with
// the newest, and the chat goes back to taking live messages.
function loadNewerMessages() {
    const state = historyLoadState;
    if (state.loadingNewer || !state.hasNewer || state.newestId === null) return;
    state.loadingNewer = true;
    const seq = channelSwitchSeq;

    fetch(apiUrl(`/api/messages?channel=${currentChannel}&after_id=${state.newestId}&_=${Date.now()}`))
        .then(r => r.json())
        .then(messages => {
            if (seq !== channelSwitchSeq) return;
            // Appended below what's on screen, so the view doesn't move.
            messages.forEach(msg => addMessage(msg));
            if (messages.length > 0) state.newestId = messages[messages.length - 1].id;
            state.hasNewer = messages.length >= HISTORY_PAGE_SIZE;
            updateScrollToBottomButton();
        })
        .catch(err => console.error('Failed to load newer messages:', err))
        .finally(() => {
            if (seq === channelSwitchSeq) state.loadingNewer = false;
        });
}

// Whether a message falls outside the run of messages currently loaded,
// in the same timestamp-then-id order the chat is sorted by.
function isOutsideLoadedRange(data) {
    const messages = document.querySelectorAll('#messagesContainer .message');
    if (!messages.length) return false;
    const before = (aTs, aId, bTs, bId) => (aTs < bTs) || (aTs === bTs && Number(aId) < Number(bId));
    const first = messages[0].dataset;
    const last = messages[messages.length - 1].dataset;
    if (historyLoadState.hasNewer && before(last.timestamp, last.id, data.timestamp, data.id)) return true;
    if (historyLoadState.hasMore && before(data.timestamp, data.id, first.timestamp, first.id)) return true;
    return false;
}

// Consecutive messages from the same sender, close enough together in
// time, are visually grouped — only the first shows the avatar and
// name/timestamp header, the rest just show their content. 7 minutes
// matches Discord's own well-known convention for this: long enough
// that an ordinary back-to-back conversation stays grouped, short
// enough that someone posting again hours later still gets their own,
// clearly-timestamped header rather than silently attaching to
// whatever they last said. Never grouped for a reply, though (elsewhere
// data.reply_to_id is checked directly for that) — a reply quote
// already references a specific earlier message, and hiding who's
// doing the replying just because it happens to match the message
// directly above would be more confusing than helpful, not less.
const GROUPING_WINDOW_MS = 7 * 60 * 1000;

function isSameDate(timestampA, timestampB) {
    if (!timestampA || !timestampB) return false;
    const a = new Date(timestampA), b = new Date(timestampB);
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function shouldGroupMessages(senderIdA, timestampA, senderIdB, timestampB) {
    if (!senderIdA || !senderIdB || senderIdA !== senderIdB) return false;
    // A same-day check on top of the time window below, not redundant
    // with it — the window alone would still group, say, an 11:58pm
    // message with a 12:02am one from the same person, which reads as
    // still "yesterday" to anyone glancing at it despite genuinely
    // being the next day.
    if (!isSameDate(timestampA, timestampB)) return false;
    const diff = Math.abs(new Date(timestampA) - new Date(timestampB));
    return diff <= GROUPING_WINDOW_MS;
}

// "Today" / "Yesterday" for the last two days, the full date otherwise
// — the same convention Discord itself uses for this.
function formatDateDivider(timestamp) {
    const date = new Date(timestamp);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMsgDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const diffDays = Math.round((startOfToday - startOfMsgDay) / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    return date.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function buildDateDividerHtml(timestamp) {
    return `<div class="date-divider"><span>${escapeHtml(formatDateDivider(timestamp))}</span></div>`;
}

// Used specifically after a "load older history" batch finishes (see
// loadOlderMessages()) — deliberately a full recompute across every
// currently-loaded message rather than trying to incrementally patch
// dividers message-by-message during that batch, the way grouping
// itself does. A single prepended batch can span several day
// boundaries at once, and can mean a divider that used to correctly
// sit before some message no longer belongs there at all (an even older
// message from the same day just got loaded above it) — recomputing
// from scratch sidesteps needing to reason about removing, moving, and
// adding dividers all in the same pass, at the cost of a little
// redundant work on an operation that only ever happens when someone
// deliberately scrolls up for more history, not on every message.
function refreshDateDividers(container) {
    container.querySelectorAll('.date-divider').forEach(el => el.remove());
    const messageEls = container.querySelectorAll('.message');
    let lastTimestamp = null;
    messageEls.forEach(msgEl => {
        const ts = msgEl.dataset.timestamp;
        if (!isSameDate(lastTimestamp, ts)) {
            msgEl.insertAdjacentHTML('beforebegin', buildDateDividerHtml(ts));
        }
        lastTimestamp = ts;
    });
}

// Companion to refreshDateDividers() for the same reason: a message
// inserted somewhere other than the very end (see addMessage()'s
// 'sorted' mode, used when a moved message lands among already-loaded
// history) can disrupt the grouped/ungrouped status of both its new
// neighbors at once. Recomputing the whole channel from scratch is
// simpler and safer than reasoning about exactly which one or two
// messages need patching, and this only ever runs on a move, not on
// every message.
function refreshGrouping(container) {
    const messageEls = container.querySelectorAll('.message');
    let previous = null;
    messageEls.forEach(msgEl => {
        const isReply = !!msgEl.dataset.replyToId;
        const grouped = !isReply && previous && shouldGroupMessages(
            previous.dataset.senderId, previous.dataset.timestamp,
            msgEl.dataset.senderId, msgEl.dataset.timestamp
        );
        msgEl.classList.toggle('message-grouped', !!grouped);
        previous = msgEl;
    });
}

function addMessage(data, insertMode = 'append') {
    const container = document.getElementById('messagesContainer');
    if (!container) return;

    // Messages loaded from history (/api/messages) come back with the
    // field named message_type — the actual database column name.
    // Messages delivered live over the socket use type instead, set
    // explicitly in each socket emit. Normalized once here rather than
    // at each call site, so nothing added later falls into the same
    // gap this already caused: a calendar event rendered as raw JSON
    // text instead of its card, specifically because history-loaded
    // messages never had a `type` field at all to match against.
    const msgType = data.type || data.message_type || 'text';
    
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message' + (data.pinned ? ' message-pinned' : '');
    messageDiv.dataset.id = data.id;
    // Stashed here (rather than recomputed later) so startReply() can
    // read them straight off the DOM when this message gets replied to
    // — avoids needing a second, separate lookup path against the
    // original data for every message ever rendered, most of which
    // will never actually be replied to.
    messageDiv.dataset.sender = data.sender || '';
    messageDiv.dataset.senderId = data.sender_id || '';
    messageDiv.dataset.timestamp = data.timestamp || '';
    messageDiv.dataset.replyToId = data.reply_to_id || '';
    // The raw, unrendered text — used when this message gets edited
    // (see startEdit()), which needs the original source text back,
    // not the mentions/emoji/link-processed HTML currently on screen.
    messageDiv.dataset.rawContent = data.content || '';
    messageDiv.dataset.replySummary = summarizeMessageForReply(data, msgType);
    
    const time = new Date(data.timestamp).toLocaleTimeString([], {
        hour: '2-digit', 
        minute: '2-digit'
    });
    // A short month/day (no year, no weekday — that fuller form is what
    // the date divider above already shows once per day) alongside the
    // time specifically in the main header, the one shown for the
    // first message in a group. The compact, hover-only timestamp used
    // for grouped continuations (see message-timestamp-compact below)
    // deliberately keeps just the time — grouping never crosses a day
    // boundary (see shouldGroupMessages), so every grouped message
    // already shares its group's own date, and repeating it there would
    // just be clutter with no new information.
    const dateTime = new Date(data.timestamp).toLocaleDateString([], {
        month: 'short', day: 'numeric'
    }) + ', ' + time;
    
    let contentHtml = msgType === 'calendar_event'
        ? buildCalendarEventHtml(data.content)
        : msgType === 'poll'
        ? buildPollHtml(data.id, data.content, data.poll_votes)
        : `<div class="message-text">${renderMessageText(data.content)}</div>`;

    // A reply's quote sits above its own content — built from the
    // snapshot save_message() took server-side at send time (see
    // reply_to_sender/reply_to_summary), not a live lookup against the
    // original message, so it keeps showing correctly even if that
    // original was since deleted or isn't currently loaded.
    // data-jump-to is handled by a single delegated listener further
    // down, which just no-ops if the original isn't on-screen to jump to.
    const replyQuoteHtml = data.reply_to_id ? `
        <div class="message-reply-quote" data-jump-to="${data.reply_to_id}">
            <span class="reply-quote-sender">${escapeHtml(data.reply_to_sender || 'Someone')}</span>
            <span class="reply-quote-text">${escapeHtml(stripFormatting(data.reply_to_summary || ''))}</span>
        </div>
    ` : '';

    // Present from the start for a history-loaded message that already
    // has one; absent for a message that was *just* sent, until the
    // separate 'link_preview_ready' event (handled elsewhere) patches
    // it in once the background fetch actually completes.
    const linkPreviewHtml = buildLinkPreviewHtml(data.link_preview);
    
    if (data.file || data.file_url) {
        const rawFileName = data.file?.filename || data.file_name || '';
        const fileUrl = safeUrl(resolveUrl(data.file?.url || data.file_url));
        const fileName = escapeHtml(rawFileName);
        const mimeType = escapeHtml(data.file?.mime_type || data.mime_type || '');

        if (msgType === 'voice') {
            contentHtml += `
                <div class="voice-message">
                    <span class="voice-message-icon" aria-hidden="true">🎤</span>
                    <audio controls preload="metadata" src="${fileUrl}"></audio>
                </div>
            `;
        } else if (looksLikeImageFile(mimeType, rawFileName)) {
            // The URL goes in a data-* attribute, read by the delegated
            // click handler below, rather than interpolated into an
            // inline onclick="..." string — a URL containing a quote
            // and parentheses could otherwise break out of that inline
            // JS string (HTML-entity-decoding happens before an
            // event-handler attribute is parsed as JS, so escapeHtml()'s
            // quote-encoding alone doesn't fully neutralize it there).
            contentHtml += `
                <div class="message-image" data-image-url="${fileUrl}">
                    <img src="${fileUrl}" alt="${fileName}" loading="lazy">
                </div>
            `;
        } else if (mimeType && mimeType.startsWith('video/')) {
            contentHtml += `
                <div class="message-video">
                    <video controls preload="metadata">
                        <source src="${fileUrl}" type="${mimeType}">
                    </video>
                </div>
            `;
        } else {
            const fileSize = formatFileSize(data.file?.size || data.file_size || 0);
            const fileIcon = getFileIcon(mimeType);
            contentHtml += `
                <div class="message-file">
                    <a href="${fileUrl}" target="_blank" class="file-attachment">
                        <div class="file-icon">${fileIcon}</div>
                        <div class="file-info">
                            <div class="file-name">${fileName}</div>
                            <div class="file-size">${fileSize}</div>
                        </div>
                    </a>
                </div>
            `;
        }
    }
    
    const reactionsHtml = buildReactionsHtml(data.id, data.reactions || {});
    messageReactions[data.id] = data.reactions || {};

    // Own messages are deletable by their sender; any message is
    // deletable by an admin (window.IS_ADMIN — an authenticated /admin
    // session in *this* browser) or the designated owner (window.IS_OWNER
    // — tied to this person's Home Assistant identity, no password
    // needed).
    const canDelete = !!data.sender_id &&
        (data.sender_id === window.AUTO_CHAT_USER_ID || window.IS_ADMIN || window.IS_OWNER);
    const deleteBtnHtml = canDelete
        ? `<button class="action-btn action-btn-danger" onclick="deleteMessage(${data.id})" title="Delete message">🗑️</button>`
        : '';

    // Same eligibility as delete — moving doesn't change what a message
    // says or who it's attributed to the way editing would, so it gets
    // delete's permission model (own message, admin, or owner) rather
    // than edit's stricter sender-only one. See move_message()
    // server-side for the matching check.
    const canMove = canDelete;
    const moveBtnHtml = canMove
        ? `<button class="action-btn" onclick="openMoveChannelPicker(${data.id}, this)" title="Move to another channel">📤</button>`
        : '';

    // Editing is sender-only, deliberately with no admin or owner
    // override the way delete has — see edit_message() server-side for
    // the reasoning. Only offered for a plain text message; there's no
    // freeform text on a file, GIF, or calendar event to edit.
    const canEdit = !!data.sender_id && data.sender_id === window.AUTO_CHAT_USER_ID && msgType === 'text';
    const editBtnHtml = canEdit
        ? `<button class="action-btn" onclick="startEdit(${data.id})" title="Edit message">✏️</button>`
        : '';

    const editedLabelHtml = data.edited_at ? '<span class="message-edited-label">(edited)</span>' : '';

    // Messages posted by Home Assistant automations (see ha_bridge.py) carry
    // this fixed sender id; label them so a bot message is never mistaken for
    // a person, even when an automation gives it a person-like display name.
    const botBadgeHtml = data.sender_id === 'ha-bot' ? '<span class="message-bot-badge">BOT</span>' : '';

    const pinnedLabelHtml = data.pinned ? '<span class="message-pinned-label">📌 Pinned</span>' : '';

    // Open to everyone on any message (see pin_message() server-side for
    // why this doesn't need the same ownership check delete/move/edit
    // do) — the button itself just toggles between the two actions
    // based on current state, same as a reaction pill's active/inactive
    // look. action-pin-btn is a stable hook setMessagePinnedState() uses
    // to update this in place when a 'message_pinned'/'message_unpinned'
    // event arrives, without re-rendering the whole message.
    const pinBtnHtml = `<button class="action-btn action-pin-btn${data.pinned ? ' action-btn-active' : ''}" onclick="${data.pinned ? 'unpinMessage' : 'pinMessage'}(${data.id})" title="${data.pinned ? 'Unpin message' : 'Pin message'}">📌</button>`;

    messageDiv.innerHTML = `
        <div class="message-avatar">${avatarInnerHtml(data.avatar_url, data.sender)}<span class="message-timestamp-compact">${time}</span></div>
        <div class="message-content">
            <div class="message-header">
                <span class="message-author">${escapeHtml(data.sender)}</span>
                ${botBadgeHtml}
                <span class="message-timestamp">${dateTime}</span>
                ${editedLabelHtml}
                ${pinnedLabelHtml}
            </div>
            ${replyQuoteHtml}
            ${contentHtml}
            ${linkPreviewHtml}
            ${reactionsHtml}
        </div>
        <div class="message-actions">
            <button class="action-btn" onclick="startReply(${data.id})" title="Reply">↩️</button>
            <button class="action-btn" onclick="openReactionPicker(${data.id}, this)" title="Add reaction">😊</button>
            ${pinBtnHtml}
            ${editBtnHtml}
            ${moveBtnHtml}
            ${deleteBtnHtml}
        </div>
    `;
    
    // 'prepend' is used when loading older history (see
    // loadOlderMessages()) — inserting one at a time at the very top of
    // an already-scrolled container is why that function walks its
    // batch backwards rather than forwards; every other call site
    // (live messages, initial channel load, search-result jumps) keeps
    // the default append.
    if (insertMode === 'prepend') {
        const nextSibling = container.firstElementChild;
        // This message's own grouping status depends on whatever ends up
        // immediately *before* it, which doesn't exist yet at this point
        // in a prepend (an even-older message might still be prepended
        // ahead of it later in the same batch, by a subsequent call) —
        // it starts ungrouped, showing its own header, matching what's
        // actually true right now: given what's currently loaded, it's
        // the oldest.
        container.insertBefore(messageDiv, container.firstChild);
        // What *does* need to be settled immediately: whether the
        // message that used to be the oldest-loaded (nextSibling) should
        // now become grouped, given this one just became its new,
        // immediate predecessor.
        if (nextSibling && !nextSibling.dataset.replyToId && shouldGroupMessages(
            data.sender_id, data.timestamp,
            nextSibling.dataset.senderId, nextSibling.dataset.timestamp
        )) {
            nextSibling.classList.add('message-grouped');
        }
    } else if (insertMode === 'sorted') {
        // Used when a message arrives that isn't necessarily the newest
        // thing in the channel — specifically, a message that just got
        // moved here (see the 'message_moved_in' handler), which could
        // be older than everything currently on screen. Finds the first
        // already-loaded message that comes *after* this one in time
        // and inserts immediately before it; if nothing does (this is
        // the newest message loaded, or the channel is still empty),
        // falls through to the same end-of-container spot a plain
        // append would use.
        //
        // Unlike the plain prepend/append branches above, a sorted
        // insert can land in the *middle* of what's loaded and disturb
        // grouping and date dividers on both sides at once, not just
        // one — refreshDateDividers()/refreshGrouping() below handle
        // that the same way loadOlderMessages() already does for
        // dividers: a full, simple recompute rather than trying to
        // reason about exactly what shifted.
        const existing = Array.from(container.querySelectorAll('.message'));
        const dataTime = new Date(data.timestamp).getTime();
        const nextEl = existing.find(el => {
            const elTime = new Date(el.dataset.timestamp).getTime();
            if (elTime !== dataTime) return elTime > dataTime;
            // Tie-broken by id, mirroring get_messages()'s own
            // ORDER BY timestamp, id — two messages saved in the same
            // instant still need a stable relative order.
            return Number(el.dataset.id) > Number(data.id);
        });
        if (nextEl) {
            container.insertBefore(messageDiv, nextEl);
        } else {
            container.appendChild(messageDiv);
        }
        refreshDateDividers(container);
        refreshGrouping(container);
    } else {
        const previousSibling = container.lastElementChild;
        if (!data.reply_to_id && previousSibling && shouldGroupMessages(
            previousSibling.dataset.senderId, previousSibling.dataset.timestamp,
            data.sender_id, data.timestamp
        )) {
            messageDiv.classList.add('message-grouped');
        }
        // previousSibling is reused here rather than a fresh lookup —
        // it's always either the actual previous message, or (for the
        // very first message ever rendered into this channel) the
        // welcome-message placeholder div, which has no timestamp
        // dataset at all. isSameDate()'s own null-check already treats
        // that the same as "no previous message", correctly triggering
        // a divider either way without needing to special-case it here.
        if (!isSameDate(previousSibling ? previousSibling.dataset.timestamp : null, data.timestamp)) {
            container.insertAdjacentHTML('beforeend', buildDateDividerHtml(data.timestamp));
        }
        container.appendChild(messageDiv);
    }
}

// Reaction pills for every message currently rendered, keyed by message
// id: { emoji: [usernames who reacted with it] }. Kept in memory so a
// live 'reaction_updated' event can patch just the one message's pills
// back into the DOM without needing to reload the whole channel.
const messageReactions = {};

// Shared by everywhere an emoji might be either a plain Unicode
// character or a custom upload's :name: (a reaction pill, the emoji
// grid's Recent tab) — customEmojis is the authoritative source of
// truth for which is which, since a custom emoji's name always has
// colons on both sides (see save_custom_emoji() server-side) and can
// never collide with an actual Unicode character. sizePx defaults to
// something reaction-pill-sized; the grid callers below pass their own
// larger size to match the existing Custom-tab/search-result sizing.
function renderEmojiHtml(emoji, sizePx = 18) {
    if (Object.prototype.hasOwnProperty.call(customEmojis, emoji)) {
        return `<img src="${safeUrl(resolveUrl(customEmojis[emoji]))}" alt="${escapeHtml(emoji)}" style="width: ${sizePx}px; height: ${sizePx}px; vertical-align: middle;">`;
    }
    return escapeHtml(emoji);
}

function buildReactionsHtml(messageId, reactions) {
    if (!reactions || Object.keys(reactions).length === 0) return '';
    let html = '<div class="message-reactions">';
    for (const [emoji, users] of Object.entries(reactions)) {
        if (!users || users.length === 0) continue;
        const isActive = users.includes(currentUser);
        // The emoji goes in a data-attribute (browser-decoded on read via
        // .dataset) rather than interpolated into an onclick="..." string
        // — a custom emoji name or username with a quote in it would
        // otherwise be able to break out of the attribute.
        html += `
            <div class="reaction ${isActive ? 'active' : ''}" data-message-id="${messageId}" data-emoji="${escapeHtml(emoji)}">
                ${renderEmojiHtml(emoji)} <span class="reaction-count">${users.length}</span>
            </div>
        `;
    }
    html += '</div>';
    return html;
}

function renderMessageReactions(messageId) {
    const messageDiv = document.querySelector(`.message[data-id="${messageId}"]`);
    if (!messageDiv) return;
    const content = messageDiv.querySelector('.message-content');
    if (!content) return;

    const existing = content.querySelector('.message-reactions');
    const html = buildReactionsHtml(messageId, messageReactions[messageId]);

    if (!html) {
        if (existing) existing.remove();
        return;
    }
    if (existing) {
        existing.outerHTML = html;
    } else {
        content.insertAdjacentHTML('beforeend', html);
    }
}

// Clicking any reaction pill toggles it — handled here via delegation
// (rather than a per-pill onclick) since pills are re-created often as
// reactions come and go.
document.addEventListener('click', (e) => {
    const pill = e.target.closest('.reaction');
    if (!pill) return;
    const messageId = pill.dataset.messageId;
    const emoji = pill.dataset.emoji;
    if (messageId && emoji) toggleReaction(Number(messageId), emoji);
});

// For a live change that can make a message already on screen taller
// (a reaction, a poll vote, an edit). If the view was at the bottom
// before the change, it scrolls down again afterwards, so the last
// message's new reaction row or longer text doesn't end up hidden
// behind the message box. Someone scrolled up reading history stays
// where they are.
function keepBottomInView(change) {
    const container = document.getElementById('messagesContainer');
    const wasNearBottom = isNearBottom(container);
    change();
    if (wasNearBottom) scrollToBottom();
}

function scrollToBottom() {
    const container = document.getElementById('messagesContainer');
    if (container) container.scrollTop = container.scrollHeight;
}

// Images finish loading asynchronously, after they've already been
// inserted into the DOM — each one that loads grows the page a bit more.
// A single scrollToBottom() called right after rendering measures the
// page before that growth happens, so on a channel with attachments you
// can land noticeably above the actual most recent message. This re-runs
// the scroll whenever a newly-added image finishes loading (or fails to).
//
// Only scrolls again if still near the bottom at that moment, though —
// this used to force it unconditionally, which broke scrolling up
// through history entirely on a channel with older, lazy-loaded photos
// or attachments: scrolling up brings a previously off-screen, not-yet-
// loaded image into view, the browser starts loading it right then, and
// the instant it finishes, this fired and yanked the view straight back
// down — even though scrolling up was the whole point. Checking
// isNearBottom() first means a stale listener from an image nowhere
// near the bottom can never do that.
function scrollToBottomRobust() {
    scrollToBottom();
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    // This only ever runs right after a fresh channel load or switch —
    // its two only call sites — so nothing here can be "the user
    // scrolled away", full stop, for a while yet: they can't have
    // deliberately moved away from content that only just appeared.
    // A generous settling window (1.5s) treats every image finishing
    // within it as still part of that initial load-in, re-scrolling
    // unconditionally — needed because a freshly-loaded, message-heavy
    // channel can easily have several avatars still loading at once,
    // and checking isNearBottom() on every single one of them
    // individually could see a gap larger than the threshold from
    // *other* images not done yet, even though the person never
    // touched the scrollbar. Past that window, this falls back to the
    // same isNearBottom() check as before — which is what actually
    // keeps a much-later image load (say, one scrolled up to and into
    // view long after this channel settled) from yanking the view
    // back down out from under someone deliberately reading history.
    const settlingUntil = Date.now() + 1500;
    const rescrollIfAppropriate = () => {
        if (Date.now() < settlingUntil || isNearBottom(container)) scrollToBottom();
    };
    container.querySelectorAll('img').forEach(img => {
        if (!img.complete) {
            img.addEventListener('load', rescrollIfAppropriate, { once: true });
            img.addEventListener('error', rescrollIfAppropriate, { once: true });
        }
    });
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    // Escaping quotes too (not just <, >, &) matters because this value
    // often gets dropped into an HTML *attribute* (onclick="...", alt="..."),
    // not just text content — a bare quote character there breaks out of
    // the attribute and enables injecting arbitrary attributes/handlers.
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Turns http(s) URLs in plain message text into clickable links. Escapes
// everything itself (both the surrounding text and the URLs) — callers
// should NOT also run escapeHtml() on text passed through here, or
// entities would get double-escaped.
// Swaps @Name for an opaque placeholder token BEFORE linkifyText runs,
// and hands back the real names separately rather than embedding them
// in the placeholder text itself — anything embedded would go through
// linkifyText's own HTML-escaping pass along with the surrounding text,
// and escaping a name a second time on the way back out (a name with an
// apostrophe, say) would show literal &#39; instead of an apostrophe.
// Keeping the names in an array and re-inserting by index sidesteps
// that entirely. Longest names first, so "@John Smith" matches whole
// rather than a shorter "@John" grabbing part of it.
function highlightMentions(text) {
    if (!text || !window.mentionableNames || window.mentionableNames.length === 0) {
        return { text: text || '', mentions: [] };
    }
    const sorted = [...window.mentionableNames].sort((a, b) => b.length - a.length);
    const pattern = sorted.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    // (?!\w) rather than \b at the end — \b only fires on a transition
    // between a word and non-word character, which breaks for a name
    // that itself ends in punctuation ("A.J.", "Jon Jr."): the period
    // and the space after it are both non-word characters, so \b can
    // never find a valid transition there and the match silently fails.
    // (?!\w) just asserts "not immediately followed by a word
    // character" — true end-of-string included — which is what's
    // actually wanted and correctly covers ordinary names too.
    const mentionRegex = new RegExp(`@(${pattern})(?!\\w)`, 'g');
    const mentions = [];
    const replaced = text.replace(mentionRegex, (match, name) => {
        const idx = mentions.length;
        mentions.push(name);
        return `\x00MENTION${idx}\x00`;
    });
    return { text: replaced, mentions };
}

function restoreMentionPlaceholders(html, mentions) {
    if (!mentions || mentions.length === 0) return html;
    return html.replace(/\x00MENTION(\d+)\x00/g, (match, idxStr) => {
        const name = mentions[Number(idxStr)];
        return name !== undefined ? `<span class="mention">@${escapeHtml(name)}</span>` : match;
    });
}

// Mirrors highlightMentions/restoreMentionPlaceholders exactly, and for
// the same reason: a :shortcode: needs to become real <img> HTML
// eventually, but linkifyText() below still needs to see (and safely
// escape) everything else in the message as plain text first. Swapping
// it for a placeholder — a null-byte-delimited token that's not an
// HTML-special character, so escaping/linkifying can't mangle it —
// keeps the two steps from interfering with each other, exactly like
// mentions already do.
//
// URL segments are explicitly identified and skipped entirely (using
// the same pattern linkifyText() itself uses for this) rather than
// just relying on running before/after it — confirmed directly that
// skipping this step breaks in a genuinely bad way: a URL whose path
// happens to contain a :name:-shaped segment matching a real uploaded
// emoji (e.g. https://example.com/:smug:/page) would otherwise get a
// full <img> tag spliced into the middle of the eventual href
// attribute, corrupting the whole tag's HTML structure, not just
// looking a little odd.
function highlightCustomEmoji(text) {
    if (!text || !customEmojis || Object.keys(customEmojis).length === 0) {
        return { text: text || '', emojiShortcodes: [] };
    }
    const emojiShortcodes = [];
    const replaceInSegment = (segment) => segment.replace(/:[a-zA-Z0-9_+-]+:/g, (match) => {
        // Only a *known* uploaded emoji's exact name gets swapped out —
        // anything else matching the :word: shape (someone typing
        // ":shrug:" when no such emoji has ever been uploaded) is left
        // as perfectly ordinary text.
        if (!Object.prototype.hasOwnProperty.call(customEmojis, match)) return match;
        const idx = emojiShortcodes.length;
        emojiShortcodes.push(match);
        return `\x00EMOJI${idx}\x00`;
    });

    const urlPattern = /https?:\/\/[^\s<>"'\x00]+/g;
    let result = '';
    let lastIndex = 0;
    let match;
    while ((match = urlPattern.exec(text)) !== null) {
        result += replaceInSegment(text.slice(lastIndex, match.index));
        result += match[0]; // the URL itself, left completely untouched
        lastIndex = match.index + match[0].length;
    }
    result += replaceInSegment(text.slice(lastIndex));
    return { text: result, emojiShortcodes };
}

function restoreCustomEmojiPlaceholders(html, emojiShortcodes) {
    if (!emojiShortcodes || emojiShortcodes.length === 0) return html;
    return html.replace(/\x00EMOJI(\d+)\x00/g, (match, idxStr) => {
        const shortcode = emojiShortcodes[Number(idxStr)];
        // sizePx=22: noticeably larger than surrounding text (matching
        // how Discord/Slack render an inline custom emoji within a
        // message), but smaller than the picker grid's own 28px.
        return shortcode !== undefined ? renderEmojiHtml(shortcode, 22) : match;
    });
}

// Mentions, custom emoji and links for a run of plain text, in the right
// order, without each caller having to know about the placeholder
// mechanism. Escapes everything itself.
function renderPlainText(text) {
    const { text: afterMentions, mentions } = highlightMentions(text || '');
    const { text: afterEmoji, emojiShortcodes } = highlightCustomEmoji(afterMentions);
    const linkified = linkifyText(afterEmoji);
    const withMentions = restoreMentionPlaceholders(linkified, mentions);
    return restoreCustomEmojiPlaceholders(withMentions, emojiShortcodes);
}

const FORMAT_TAGS = { 1: '<strong>', 2: '</strong>', 3: '<em>', 4: '</em>' };
// Every pattern here has exactly one way to match a given span, so a
// long hostile message costs linear time, not quadratic: list text must
// start with a non-space after the \s+, bold text can't contain "**",
// and italic text can't contain its own marker. server.py mirrors these.
const BULLET_LINE = /^\s*[-*•]\s+(\S.*)$/;
const NUMBERED_LINE = /^\s*(\d{1,3})[.)]\s+(\S.*)$/;
const BOLD_STARS = /(?<![\w*])\*\*(?=[^\s*])((?:[^*\n]|\*(?!\*))+?)(?<=[^\s*])\*\*(?![\w*])/g;
const ITALIC_STAR = /(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g;
const ITALIC_UNDERSCORE = /(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\w_])/g;
const CODE_FENCE_OPEN = /^\s*```/;
const CODE_FENCE_CLOSE = /^\s*```\s*$/;

// **bold**, *italic* / _italic_ and `code` within one line of text.
// Formatting is swapped for \x00 placeholders before renderPlainText()
// escapes the text, and only fixed tags are put back afterward, so no
// user text ever reaches innerHTML unescaped. URLs are shielded while the
// emphasis patterns run so an underscore or asterisk inside a link can't
// turn into <em> in the middle of its href. Emphasis markers must sit at
// a word boundary, which keeps snake_case, 5*3*2 and :custom_emoji:
// untouched.
function renderInlineText(text) {
    const codeSpans = [];
    let t = text.replace(/(`{1,3})([^`\n]+?)\1/g, (m, ticks, code) => {
        codeSpans.push(code);
        return `\x00K${codeSpans.length - 1}\x00`;
    });
    const urls = [];
    t = t.replace(/https?:\/\/[^\s<>"'\x00]+/g, (raw) => {
        const url = trimUrlTrailingPunctuation(raw);
        if (!url) return raw;
        urls.push(url);
        return `\x00U${urls.length - 1}\x00` + raw.slice(url.length);
    });
    t = t
        .replace(BOLD_STARS, '\x00F1\x00$1\x00F2\x00')
        .replace(ITALIC_STAR, '\x00F3\x00$1\x00F4\x00')
        .replace(ITALIC_UNDERSCORE, '\x00F3\x00$1\x00F4\x00');
    t = t.replace(/\x00U(\d+)\x00/g, (m, i) => urls[Number(i)]);
    return renderPlainText(t)
        .replace(/\x00F([1-4])\x00/g, (m, k) => FORMAT_TAGS[k])
        .replace(/\x00K(\d+)\x00/g, (m, i) => `<code class="md-inline-code">${escapeHtml(codeSpans[Number(i)])}</code>`);
}

// Every place message text is shown (the feed, edits, search results)
// goes through here. Block-level formatting first — ``` fenced code
// blocks and - / 1. lists — then inline formatting for everything else.
function renderMessageText(text) {
    // \x00 is reserved for the placeholders above; a hand-crafted message
    // containing one could otherwise forge them.
    const lines = String(text || '').replace(/\x00/g, '').split('\n');
    const out = [];
    let prose = [];
    const flushProse = () => {
        if (prose.length) out.push(renderInlineText(prose.join('\n')));
        prose = [];
    };
    let i = 0;
    while (i < lines.length) {
        if (CODE_FENCE_OPEN.test(lines[i])) {
            let close = i + 1;
            while (close < lines.length && !CODE_FENCE_CLOSE.test(lines[close])) close++;
            if (close < lines.length) {
                flushProse();
                const code = lines.slice(i + 1, close).join('\n');
                out.push(`<pre class="md-code-block"><code>${escapeHtml(code)}</code></pre>`);
                i = close + 1;
                continue;
            }
        }
        const numbered = lines[i].match(NUMBERED_LINE);
        if (numbered || BULLET_LINE.test(lines[i])) {
            flushProse();
            const pattern = numbered ? NUMBERED_LINE : BULLET_LINE;
            const items = [];
            let m;
            while (i < lines.length && (m = lines[i].match(pattern))) {
                items.push(`<li>${renderInlineText(m[m.length - 1])}</li>`);
                i++;
            }
            out.push(numbered
                ? `<ol class="md-list" start="${Number(numbered[1])}">${items.join('')}</ol>`
                : `<ul class="md-list">${items.join('')}</ul>`);
            continue;
        }
        prose.push(lines[i]);
        i++;
    }
    flushProse();
    return out.join('');
}

// Four shapes, tried in this order:
// 1. FORMATTED NANP — has a separator/parens/a leading '+' somewhere in
//    a 3-3-4 grouping (that formatting is itself the signal, so digit
//    groups aren't otherwise restricted): "(415) 555-2671",
//    "+1 555-123-4567".
// 2. BARE NANP — an unbroken run of digits with no separators at all,
//    accepted only as exactly 10 or 11 NANP-shaped digits (area code
//    and exchange code both starting 2-9, optional leading '1') —
//    without that restriction, a plain 10-digit string like an order
//    number would constantly false-positive as a phone number.
//    (?<!\d) keeps it from matching a 10-digit slice out of the middle
//    of a longer, unrelated run of digits. NANP is deliberately the
//    only bare (unformatted) shape accepted — an international number
//    with no separators at all is indistinguishable from an arbitrary
//    long numeric ID without a leading '+', which #4 already requires.
// 3. INTERNATIONAL, grouped — a '+', a 1-3 digit country code, then at
//    least one *separator-led* digit group: "+44 20 7946 0958". The
//    separator before each group is mandatory here specifically so a
//    short, unformatted "+123" can't satisfy this by splitting itself
//    into fake single-digit "groups".
// 4. INTERNATIONAL, ungrouped — a '+' followed by 7-15 plain digits
//    with no separators at all: "+442079460958". The digit-count
//    bounds are what keeps something like "+1" or "+123" from matching.
// An optional "x123"/"ext. 123"/"extension 123" suffix is captured into
// its own group (see phoneMatchToTelHref()) rather than swallowed into
// the phone number itself.
const PHONE_PATTERN_SOURCE =
    '(?:(?:\\+\\d{1,3}|1)[-.\\s])?\\(?\\d{3}\\)?[-.\\s]\\d{3}[-.\\s]?\\d{4}' +
    '|(?<!\\d)(?:1[-.\\s]?)?[2-9]\\d{2}[2-9]\\d{6}' +
    '|\\+\\d{1,3}(?:[-.\\s]\\d{1,8}){1,5}' +
    '|\\+\\d{7,15}';

// Only digits (plus a leading '+' for an international number) are
// meaningful to a dialer — strips whatever separators/parens/spaces the
// person actually typed, and folds a captured extension in per RFC
// 3966 (;ext=...) rather than dropping it on the floor.
function phoneMatchToTelHref(phoneGroup, extGroup) {
    const href = 'tel:' + (phoneGroup.trim().startsWith('+') ? '+' : '') + phoneGroup.replace(/\D/g, '');
    return extGroup ? `${href};ext=${extGroup}` : href;
}

// One-line plain text for a reply preview: the formatting marks are
// removed exactly as renderMessageText() would hide them. Rendered into
// an inert <template>, so no image in it loads and nothing runs.
function stripFormatting(text) {
    const tpl = document.createElement('template');
    tpl.innerHTML = renderMessageText(text);
    const root = tpl.content;
    root.querySelectorAll('ol').forEach(ol => {
        const start = Number(ol.getAttribute('start')) || 1;
        ol.querySelectorAll(':scope > li').forEach((li, i) => li.prepend(`${start + i}. `));
    });
    root.querySelectorAll('ul > li').forEach(li => li.prepend('• '));
    root.querySelectorAll('li, pre').forEach(el => {
        el.before(' ');
        el.after(' ');
    });
    root.querySelectorAll('img[alt]').forEach(img => img.replaceWith(img.alt));
    return root.textContent.replace(/\s+/g, ' ').trim();
}

// Trailing punctuation almost always belongs to the sentence, not the
// link — "check this out: https://example.com." should not swallow the
// period, and "**https://example.com**" should not swallow the bold
// markers. Strips one character at a time so "(see https://example.com)."
// unwraps correctly in either order. A closing paren/bracket is only
// stripped if it has no matching opener earlier in the URL, since some
// real URLs (e.g. Wikipedia article titles) legitimately end in one.
// extract_single_url() server-side mirrors this.
function trimUrlTrailingPunctuation(url) {
    // Counted once and walked backwards: re-counting on every step made a
    // link followed by thousands of ")" take quadratic time.
    const count = (ch) => url.split(ch).length - 1;
    const opens = { ')': count('('), ']': count('[') };
    const closes = { ')': count(')'), ']': count(']') };
    let end = url.length;
    while (end > 0) {
        const ch = url[end - 1];
        if ('.,!?:;*'.includes(ch)) {
            end -= 1;
        } else if ((ch === ')' || ch === ']') && opens[ch] < closes[ch]) {
            closes[ch] -= 1;
            end -= 1;
        } else {
            break;
        }
    }
    return url.slice(0, end);
}

function linkifyText(text) {
    if (!text) return '';
    // URL and phone-number detection share a single scan (URL
    // alternative tried first at every position) rather than two
    // separate passes over the same text — that's what keeps a
    // phone-shaped substring inside a URL (https://example.com/
    // 555-123-4567/page) from being linked a second time on its own:
    // once the URL alternative matches, scanning resumes right after
    // the whole thing, the same reason highlightCustomEmoji() above
    // has to explicitly skip over URLs too.
    const pattern = new RegExp(
        `(https?:\\/\\/[^\\s<>"'\\x00]+)|(?<phone>${PHONE_PATTERN_SOURCE})(?:\\s?(?:x|ext\\.?|extension)\\s?(?<ext>\\d{1,6}))?\\b`,
        'gi'
    );
    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
        if (match[1]) {
            const url = trimUrlTrailingPunctuation(match[1]);
            const end = match.index + url.length;
            if (!url) continue;

            result += escapeHtml(text.slice(lastIndex, match.index));
            const safeHref = escapeHtml(url); // url is guaranteed http(s):// by the regex, and can't contain a quote character (excluded from the match), so this is just attribute-encoding, not a scheme check
            // stopPropagation matters here: linkifyText() output sometimes
            // ends up inside an element that itself has its own onclick (a
            // search result row navigates to the message it's from) — without
            // this, clicking the link would both open it AND trigger that.
            result += `<a href="${safeHref}" target="_blank" rel="noopener noreferrer nofollow" onclick="event.stopPropagation()">${escapeHtml(url)}</a>`;
            lastIndex = end;
            pattern.lastIndex = end; // resume scanning right after whatever we actually linked, since trimming may have moved it earlier than the raw regex match
        } else if (match.groups && match.groups.phone) {
            result += escapeHtml(text.slice(lastIndex, match.index));
            const telHref = phoneMatchToTelHref(match.groups.phone, match.groups.ext);
            // No target/rel here, unlike the URL link above — tel: isn't a
            // page navigation, it hands off to the device's own dialer (or
            // a "call this number?" prompt), so neither applies. Same
            // stopPropagation reasoning as the URL branch.
            result += `<a href="${escapeHtml(telHref)}" class="phone-link" onclick="event.stopPropagation()">${escapeHtml(match[0])}</a>`;
            lastIndex = match.index + match[0].length;
        }
    }
    result += escapeHtml(text.slice(lastIndex));
    return result;
}

// Shared by every place an avatar circle gets rendered client-side (chat
// messages; the "me" panel and settings preview refresh after an
// upload) — a real photo if the person has set one, else the same
// first-letter-of-name fallback this app has always shown.
function avatarInnerHtml(avatarUrl, name) {
    if (avatarUrl) {
        return `<img src="${safeUrl(resolveUrl(avatarUrl))}" alt="" class="avatar-img">`;
    }
    // Wrapped in a span (rather than a bare text node) specifically so
    // .message-grouped's CSS rule — which hides whatever's in here for
    // a grouped message — has an actual element to target; a raw text
    // node can't be selected or hidden the same way.
    return `<span class="avatar-initial">${escapeHtml((name || '?')[0])}</span>`;
}

function safeUrl(url) {
    // Only allow relative paths or http(s) URLs into src/href attributes.
    // Without this, a spoofed file/emoji URL (these can still be
    // client-supplied in the socket payload) could use a "javascript:" or
    // "data:" scheme to run script when clicked/rendered.
    if (!url) return '#';
    const s = String(url);
    if (s.startsWith('/') || s.startsWith('./') || s.startsWith('http://') || s.startsWith('https://')) {
        return escapeHtml(s);
    }
    return '#';
}

function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Browsers don't always supply a Content-Type for an upload — some OS/
// browser/file-type combinations leave it blank, which would otherwise
// silently downgrade a real image to a generic file-attachment block
// (icon + filename, no preview) even though it's perfectly viewable.
// When there's no mime type to go on, fall back to the file extension
// rather than assuming "not an image".
function looksLikeImageFile(mimeType, filename) {
    if (mimeType) return mimeType.startsWith('image/');
    const ext = (filename || '').split('.').pop().toLowerCase();
    return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext);
}

function getFileIcon(mimeType) {
    if (mimeType?.startsWith('image/')) return '🖼️';
    if (mimeType?.startsWith('video/')) return '🎬';
    if (mimeType?.startsWith('audio/')) return '🎵';
    if (mimeType?.includes('pdf')) return '📄';
    return '📎';
}

function uploadFile(file) {
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    fetch(apiUrl('/api/upload'), {
        method: 'POST',
        body: formData
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            selectedFile = data;
            showFilePreview(data, file);
        } else {
            alert('Upload failed: ' + data.error);
        }
    })
    .catch(err => {
        console.error('Upload error:', err);
        alert('Upload failed');
    });
}

function handleFileSelect(event) {
    const file = event.target.files[0];
    uploadFile(file);
    event.target.value = '';
}

// Pasting a screenshot (or any copied image) anywhere on the page — not
// just while the message box itself is focused — uploads it the same
// way picking a file with 📎 does. This has to be document-level rather
// than scoped to #messageInput: the first pasted image opens the
// caption/preview modal, which moves focus into the caption field, so a
// listener only on the message input would stop firing after exactly
// one paste — a real bug that shipped in the first version of this.
function handlePasteImage(event) {
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return;

    for (const item of items) {
        if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (!file) continue;
            // A pasted image typically has no real filename — give it
            // one so it doesn't show up downstream as a bare "image.png"
            // with no useful info.
            const ext = (item.type.split('/')[1] || 'png').split('+')[0];
            const named = new File([file], `pasted-screenshot-${Date.now()}.${ext}`, { type: item.type });
            event.preventDefault(); // don't also let the browser try to paste raw image bytes as text
            uploadFile(named);
            break; // only the first image if somehow more than one was pasted at once
        }
    }
}
document.addEventListener('paste', handlePasteImage);

// Dragging a file from the computer onto the chat shares it the same way
// 📎 and pasting do: upload, then the caption/preview dialog. Listens on
// the whole window so a file dropped anywhere is never opened by the
// browser itself, which would navigate away from the chat. Drops are
// ignored while a dialog (Settings, the preview itself, ...) is open, so
// nothing gets shared from somewhere unexpected.
function initFileDragAndDrop() {
    const overlay = document.getElementById('fileDropOverlay');
    const channelLabel = document.getElementById('fileDropChannel');
    if (!overlay) return;
    // dragenter/dragleave fire for every child element crossed, so only
    // the count tells when the drag has really left the window.
    let depth = 0;

    const isFileDrag = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    const canAcceptDrop = () => !document.querySelector('.modal:not(.hidden)');
    const hide = () => {
        depth = 0;
        overlay.classList.add('hidden');
    };

    window.addEventListener('dragenter', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        depth += 1;
        if (canAcceptDrop()) {
            if (channelLabel) channelLabel.textContent = currentChannel;
            overlay.classList.remove('hidden');
        }
    });
    window.addEventListener('dragover', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = canAcceptDrop() ? 'copy' : 'none';
    });
    window.addEventListener('dragleave', (e) => {
        if (!isFileDrag(e)) return;
        depth = Math.max(0, depth - 1);
        if (depth === 0) hide();
    });
    window.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        hide();
        if (!canAcceptDrop()) return;
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length === 0) return;
        if (files.length > 1) {
            alert(`You can share one file at a time, so only "${files[0].name}" will be shared.`);
        }
        uploadFile(files[0]);
    });
}

// Avatar crop drag — mouse/touch listeners live on the document (not
// just the viewport element) for move/end specifically, since a drag
// that started inside the circular viewport should keep tracking even
// if the pointer moves outside it mid-drag, rather than dropping the
// gesture the instant the cursor crosses the viewport's edge.
document.addEventListener('DOMContentLoaded', () => {
    const viewport = document.getElementById('avatarCropViewport');
    if (!viewport) return;
    viewport.addEventListener('mousedown', onAvatarCropDragStart);
    viewport.addEventListener('touchstart', onAvatarCropDragStart, { passive: false });
    document.addEventListener('mousemove', onAvatarCropDragMove);
    document.addEventListener('touchmove', onAvatarCropDragMove, { passive: false });
    document.addEventListener('mouseup', onAvatarCropDragEnd);
    document.addEventListener('touchend', onAvatarCropDragEnd);

    const zoomSlider = document.getElementById('avatarCropZoom');
    if (zoomSlider) zoomSlider.addEventListener('input', onAvatarCropZoomChange);
});


function showFilePreview(data, file) {
    const modal = document.getElementById('fileModal');
    const content = document.getElementById('filePreviewContent');
    if (!modal || !content) return;
    
    if (data.mime_type.startsWith('image/')) {
        content.innerHTML = `<img src="${safeUrl(resolveUrl(data.url))}" alt="${escapeHtml(data.filename)}">`;
    } else if (data.mime_type.startsWith('video/')) {
        content.innerHTML = `<video controls><source src="${safeUrl(resolveUrl(data.url))}" type="${escapeHtml(data.mime_type)}"></video>`;
    } else {
        content.innerHTML = `
            <div class="file-attachment" style="padding: 32px;">
                <div class="file-icon" style="width: 64px; height: 64px; font-size: 32px;">${getFileIcon(data.mime_type)}</div>
                <div class="file-info">
                    <div class="file-name">${escapeHtml(data.filename)}</div>
                    <div class="file-size">${formatFileSize(data.size)}</div>
                </div>
            </div>
        `;
    }
    
    modal.classList.remove('hidden');
}

function closeFileModal() {
    const modal = document.getElementById('fileModal');
    if (modal) modal.classList.add('hidden');
    selectedFile = null;
}

function sendFile() {
    const captionInput = document.getElementById('fileCaption');
    const caption = captionInput ? captionInput.value : '';
    sendMessage(caption);
}

function toggleEmojiPicker() {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    const gifPicker = document.getElementById('gifPicker');
    if (gifPicker) gifPicker.classList.add('hidden');

    // If it's already open for composing (no reaction context), this
    // click closes it. Otherwise (closed, or open for a reaction) this
    // click (re)opens it anchored to the composer as normal.
    const isOpenForCompose = !picker.classList.contains('hidden') && !emojiPickerContext;
    if (isOpenForCompose) {
        hideEmojiPicker();
        return;
    }
    resetEmojiPickerPosition();
    emojiPickerContext = null;
    picker.classList.remove('hidden');
    // Clears any leftover search text/results from a previous open (e.g.
    // if it was last used as a reaction picker) so it comes back showing
    // whichever tab was last selected.
    clearEmojiSearchInput();
    switchEmojiTabProgrammatic(currentEmojiCategory);
}

function resetEmojiPickerPosition() {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    picker.style.position = '';
    picker.style.top = '';
    picker.style.left = '';
    picker.style.right = '';
    picker.style.bottom = '';
}

function hideEmojiPicker() {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    picker.classList.add('hidden');
    resetEmojiPickerPosition();
    emojiPickerContext = null;
}

function switchEmojiTab(category) {
    document.querySelectorAll('.emoji-tab').forEach(t => t.classList.remove('active'));
    if (event && event.target) event.target.classList.add('active');
    currentEmojiCategory = category;
    clearEmojiSearchInput();
    loadEmojiCategory(category);
}

function loadEmojiCategory(category) {
    const grid = document.getElementById('emojiGrid');
    if (!grid) return;
    grid.innerHTML = '';
    
    let emojis = [];
    if (category === 'recent') {
        emojis = recentEmojis;
        if (emojis.length === 0) {
            grid.innerHTML = '<div class="emoji-empty">No recent emoji yet</div>';
            return;
        }
    } else if (category === 'custom') {
        if (Object.keys(customEmojis).length === 0) {
            grid.innerHTML = '<div class="emoji-empty">No custom emojis yet</div>';
            return;
        }
        Object.entries(customEmojis).forEach(([name, url]) => {
            const item = document.createElement('div');
            item.className = 'emoji-item';
            item.title = name;
            item.innerHTML = `<img src="${safeUrl(resolveUrl(url))}" alt="${escapeHtml(name)}" style="width: 28px; height: 28px;">`;
            item.onclick = () => insertEmoji(name);
            grid.appendChild(item);
        });
        return;
    } else {
        emojis = emojiCategories[category] || [];
    }
    
    emojis.forEach(emoji => {
        const item = document.createElement('div');
        item.className = 'emoji-item';
        // Only the 'recent' list can ever actually contain a mix of
        // both kinds (insertEmoji() pushes whatever was clicked,
        // custom or Unicode, into the same array) — every other
        // category here is always pure Unicode, so this check is a
        // harmless no-op for those, not something scoped to 'recent'
        // specifically.
        if (Object.prototype.hasOwnProperty.call(customEmojis, emoji)) {
            item.innerHTML = renderEmojiHtml(emoji, 28);
            item.title = emoji;
        } else {
            item.textContent = emoji;
            item.title = emojiNames[emoji] || '';
        }
        item.onclick = () => insertEmoji(emoji);
        grid.appendChild(item);
    });
}

function clearEmojiSearchInput() {
    const searchInput = document.getElementById('emojiSearch');
    if (searchInput) searchInput.value = '';
}

// Live filter as the person types. Unicode emoji are matched against the
// generated `emojiNames` labels (the characters themselves aren't
// searchable text); custom emojis are matched against their :name:.
// Matches are pooled across every category at once rather than just
// whichever tab happens to be selected — that's what makes typing
// "cat" find 🐱 even while the Food tab is showing.
function searchEmojis(query) {
    const grid = document.getElementById('emojiGrid');
    if (!grid) return;
    const q = query.trim().toLowerCase();

    if (!q) {
        document.querySelectorAll('.emoji-tab').forEach(t => t.classList.remove('active'));
        const activeTab = document.querySelector(`.emoji-tab[onclick="switchEmojiTab('${currentEmojiCategory}')"]`);
        if (activeTab) activeTab.classList.add('active');
        loadEmojiCategory(currentEmojiCategory);
        return;
    }

    document.querySelectorAll('.emoji-tab').forEach(t => t.classList.remove('active'));
    grid.innerHTML = '';

    const seen = new Set();
    const matches = [];
    Object.values(emojiCategories).forEach(list => {
        list.forEach(emoji => {
            if (seen.has(emoji)) return;
            const name = emojiNames[emoji];
            if (name && name.includes(q)) {
                seen.add(emoji);
                matches.push({ type: 'unicode', emoji, name });
            }
        });
    });
    Object.entries(customEmojis).forEach(([name, url]) => {
        if (name.replace(/:/g, '').toLowerCase().includes(q)) {
            matches.push({ type: 'custom', name, url });
        }
    });

    if (matches.length === 0) {
        grid.innerHTML = '<div class="emoji-empty">No emoji found</div>';
        return;
    }

    // Cap results so an extremely broad query (e.g. a single common
    // letter) doesn't render hundreds of grid items at once.
    matches.slice(0, 200).forEach(match => {
        const item = document.createElement('div');
        item.className = 'emoji-item';
        if (match.type === 'unicode') {
            item.textContent = match.emoji;
            item.title = match.name;
            item.onclick = () => insertEmoji(match.emoji);
        } else {
            item.title = match.name;
            item.innerHTML = `<img src="${safeUrl(resolveUrl(match.url))}" alt="${escapeHtml(match.name)}" style="width: 28px; height: 28px;">`;
            item.onclick = () => insertEmoji(match.name);
        }
        grid.appendChild(item);
    });
}

function insertEmoji(emoji) {
    if (!recentEmojis.includes(emoji)) {
        recentEmojis.unshift(emoji);
        if (recentEmojis.length > 32) recentEmojis.pop();
        try { localStorage.setItem('recentEmojis', JSON.stringify(recentEmojis)); } catch (e) {}
    }

    if (emojiPickerContext && emojiPickerContext.messageId) {
        toggleReaction(emojiPickerContext.messageId, emoji);
        hideEmojiPicker();
        return;
    }

    const input = document.getElementById('messageInput');
    if (input) input.value += emoji;
}

// Guards the same class of race switchChannel() itself is exposed to —
// see gifRequestSeq for the same pattern applied there. Clicking
// through a couple of channels quickly (an entirely normal thing to
// do) starts a fetch for each one; nothing stopped an earlier, slower
// response from resolving *after* a newer one and applying its
// messages and scroll-to-bottom on top of whatever channel is actually
// current by then.
let channelSwitchSeq = 0;

// aroundId (optional): load a window of messages either side of that
// one instead of the newest page, for a jump from search, the pinned
// list or a reply's quote (see jumpToMessage()).
function switchChannel(slug, onLoaded, aroundId) {
    const seq = ++channelSwitchSeq;
    document.querySelectorAll('.channel').forEach(c => {
        c.classList.toggle('active', c.dataset.channel === slug);
    });
    // Before currentChannel changes below — notifyTypingStopped() (which
    // this calls) needs to still see the *old* channel to correctly tell
    // it we've stopped typing there, and every entry in typingUsers
    // belongs to that same old channel's room, which is about to be left.
    clearTypingIndicatorState();
    closeProfileCard();
    const composer = document.getElementById('messageInput');
    if (composer) saveDraft(currentChannel, composer.value);
    currentChannel = slug;
    restoreDraft(slug);
    try { localStorage.setItem('lastChannel', currentChannel); } catch (e) {}
    // A reply is tied to a message in the channel you were just in —
    // switching wipes that channel's messages from the DOM entirely, so
    // the original wouldn't even be visible anymore. Left active, the
    // preview bar would keep showing a stale "Replying to..." for a
    // message the person can no longer even see.
    cancelReply();
    markChannelRead(slug);
    // Marking the newly-active channel read only ever handles that one
    // channel — this is what actually picks up a mention (or general
    // unread activity) that happened in some *other* channel while you
    // were elsewhere, which nothing else was doing. Without it,
    // indicators only ever reflected whatever was true at the last full
    // page load, no matter how much navigating around happened in
    // between.
    refreshChannelIndicators();

    // On phone-width screens the channel sidebar is a slide-over drawer
    // (see the <768px media query) — picking a channel from it should
    // close it afterward the way any mobile nav drawer would, rather
    // than leaving it covering the very channel you just switched to.
    if (window.innerWidth <= 768) {
        setSidebarCollapsed('channel', true);
    }

    // A different channel is a fresh view, always landing at the bottom
    // (see below) — any unseen count from the channel just left doesn't
    // carry over.
    unseenMessageCount = 0;
    updateScrollToBottomBadge();
    const scrollBtn = document.getElementById('scrollToBottomBtn');
    if (scrollBtn) scrollBtn.classList.add('hidden');

    const channelEl = document.getElementById('currentChannel');
    const welcomeEl = document.getElementById('welcomeChannel');
    const inputEl = document.getElementById('messageInput');

    if (channelEl) channelEl.textContent = currentChannel;
    if (welcomeEl) welcomeEl.textContent = currentChannel;
    if (inputEl) inputEl.placeholder = `Message #${currentChannel}`;

    const container = document.getElementById('messagesContainer');
    if (container) {
        container.innerHTML = `
            <div class="welcome-message">
                <h1>Welcome to #${escapeHtml(currentChannel)}!</h1>
                <p>Stay connected with your family 👨‍👩‍👧‍👦</p>
            </div>
        `;
    }
    // Cleared immediately rather than waiting on the fetch below to
    // resolve — otherwise a scroll during that brief window could
    // trigger loadOlderMessages() using the *previous* channel's
    // oldestId against a container that no longer holds any of its
    // messages.
    historyLoadState = { loading: false, hasMore: false, oldestId: null, loadingNewer: false, hasNewer: false, newestId: null };

    if (socket) socket.emit('join', {room: currentChannel});

    const around = aroundId ? `&around_id=${encodeURIComponent(aroundId)}` : '';
    fetch(apiUrl(`/api/messages?channel=${currentChannel}${around}&_=${Date.now()}`))
        .then(r => r.json())
        .then(messages => {
            // A newer switchChannel() call has since started — this
            // response belongs to a channel the person already clicked
            // away from, so applying it now would splice a stale
            // channel's messages into whatever's actually open.
            if (seq !== channelSwitchSeq) return;
            messages.forEach(msg => addMessage(msg));
            // Same reasoning as initializeChat()'s equivalent — this
            // channel's own "load older" cursor, freshly established
            // for whatever just got loaded here.
            // A jump's window: the server sends up to JUMP_WINDOW_MESSAGES
            // either side of the target, so where the target sits says
            // whether there's more history above and below it. If the
            // target wasn't in this channel, it sent the newest page.
            const targetIndex = aroundId ? messages.findIndex(m => m.id === Number(aroundId)) : -1;
            if (targetIndex >= 0) {
                historyLoadState = {
                    loading: false,
                    hasMore: targetIndex >= JUMP_WINDOW_MESSAGES,
                    oldestId: messages[0].id,
                    loadingNewer: false,
                    hasNewer: messages.length - targetIndex - 1 >= JUMP_WINDOW_MESSAGES,
                    newestId: messages[messages.length - 1].id,
                };
                // "Welcome to #channel" belongs above the very first
                // message, not above a window from the middle.
                if (historyLoadState.hasMore) {
                    const welcome = container && container.querySelector('.welcome-message');
                    if (welcome) welcome.remove();
                }
            } else {
                historyLoadState = {
                    loading: false,
                    hasMore: messages.length === HISTORY_PAGE_SIZE,
                    oldestId: messages.length > 0 ? messages[0].id : null,
                    loadingNewer: false,
                    hasNewer: false,
                    newestId: messages.length > 0 ? messages[messages.length - 1].id : null,
                };
            }
            updateScrollToBottomButton();
            if (onLoaded) {
                // A jump scrolls to its own message (see jumpToMessage()).
                // If that message wasn't found the newest page was loaded,
                // so start at the bottom as usual.
                if (targetIndex < 0) scrollToBottom();
                onLoaded();
            } else {
                scrollToBottomRobust();
            }
        })
        .catch(err => {
            console.error('Failed to load message history:', err);
            if (seq !== channelSwitchSeq) return;
            const container = document.getElementById('messagesContainer');
            if (container) {
                container.innerHTML = '<div class="welcome-message"><h1>Couldn\'t load messages</h1><p>Check your connection and try reloading.</p></div>';
            }
        });
}

function toggleSearch() {
    const modal = document.getElementById('searchModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    const input = document.getElementById('searchInput');
    const results = document.getElementById('searchResults');
    if (input) { input.value = ''; input.focus(); }
    if (results) results.innerHTML = '<p class="hint">Type at least 2 characters and press Enter, or click Search.</p>';
}

function closeSearch() {
    const modal = document.getElementById('searchModal');
    if (modal) modal.classList.add('hidden');
}

function runSearch() {
    const input = document.getElementById('searchInput');
    const results = document.getElementById('searchResults');
    if (!input || !results) return;
    const q = input.value.trim();
    if (q.length < 2) {
        results.innerHTML = '<p class="hint">Type at least 2 characters to search.</p>';
        return;
    }
    results.innerHTML = '<p class="hint">Searching…</p>';
    fetch(apiUrl(`/api/search?q=${encodeURIComponent(q)}`))
        .then(r => r.json())
        .then(matches => {
            if (!matches.length) {
                results.innerHTML = '<p class="hint">No messages found.</p>';
                return;
            }
            results.innerHTML = '';
            matches.forEach(m => {
                const item = document.createElement('div');
                item.className = 'search-result';
                const time = new Date(m.timestamp).toLocaleString();
                item.innerHTML = `
                    <div class="search-result-meta">${escapeHtml(m.channel_icon)} ${escapeHtml(m.channel_name)} · <strong>${escapeHtml(m.sender)}</strong> · ${escapeHtml(time)}</div>
                    <div class="search-result-content">${renderMessageText(m.content)}</div>
                `;
                item.onclick = () => jumpToSearchResult(m);
                results.appendChild(item);
            });
        })
        .catch(() => {
            results.innerHTML = '<p class="hint">Search failed — check the app log.</p>';
        });
}

function jumpToSearchResult(m) {
    closeSearch();
    jumpToMessage(m.channel, m.id);
}

function findLoadedMessage(messageId) {
    return document.querySelector(`#messagesContainer .message[data-id="${Number(messageId)}"]`);
}

// Centers a message on screen and flashes it.
function revealMessage(el, smooth) {
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
    el.classList.add('highlight-flash');
    setTimeout(() => el.classList.remove('highlight-flash'), 2000);
}

// Takes you to a message from search, the pinned list or a reply's quote.
// Only the newest page of a channel is loaded normally, so this used to
// find nothing for anything older and leave you at the bottom of the
// chat. If the message is already on screen (say you'd scrolled up to
// it) it just scrolls there; otherwise it loads a window of messages
// either side of it (?around_id=, see the server's
// get_messages_around()), however far back it is. Scrolling up or down
// from there loads more (loadOlderMessages() / loadNewerMessages()).
//
// followMove: when the message isn't in that channel, ask the server
// where it is now (it may have been moved since) and try there, once.
function jumpToMessage(channel, messageId, followMove = true) {
    if (channel === currentChannel) {
        const el = findLoadedMessage(messageId);
        if (el) {
            revealMessage(el, true);
            return;
        }
    }
    const notFound = () => alert("Couldn't find that message. It may have been deleted.");
    switchChannel(channel, () => {
        const el = findLoadedMessage(messageId);
        if (el) {
            revealMessage(el, false);
            keepMessageCenteredWhileImagesLoad(el);
            return;
        }
        if (!followMove) { notFound(); return; }
        fetch(apiUrl(`/api/message-channel/${Number(messageId)}`))
            .then(r => (r.ok ? r.json() : null))
            .then(info => {
                // They've gone to another channel while this was asked.
                if (currentChannel !== channel) return;
                if (info && info.channel && info.channel !== channel) {
                    jumpToMessage(info.channel, messageId, false);
                } else {
                    notFound();
                }
            })
            .catch(notFound);
    }, messageId);
}

// Photos and avatars above the message finish loading after the jump and
// push it down out of view (iOS Safari doesn't keep the view anchored the
// way other browsers do). For a short while, re-center it as each one
// loads, unless the person has started scrolling themselves.
function keepMessageCenteredWhileImagesLoad(el) {
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    const until = Date.now() + 3000;
    let userMoved = false;
    const stop = () => { userMoved = true; };
    container.addEventListener('touchstart', stop, { once: true, passive: true });
    container.addEventListener('wheel', stop, { once: true, passive: true });
    container.addEventListener('keydown', stop, { once: true });
    const recenter = () => {
        if (!userMoved && Date.now() < until && el.isConnected) {
            el.scrollIntoView({ behavior: 'auto', block: 'center' });
        }
    };
    container.querySelectorAll('img').forEach(img => {
        if (!img.complete) {
            img.addEventListener('load', recenter, { once: true });
            img.addEventListener('error', recenter, { once: true });
        }
    });
}

function openFileBrowser() {
    const modal = document.getElementById('filesModal');
    const list = document.getElementById('filesList');
    if (!modal || !list) return;
    modal.classList.remove('hidden');
    list.innerHTML = '<p class="hint">Loading…</p>';
    fetch(apiUrl(`/api/files?channel=${currentChannel}`))
        .then(r => r.json())
        .then(files => {
            if (!files.length) {
                list.innerHTML = '<p class="hint">No files shared in this channel yet.</p>';
                return;
            }
            list.innerHTML = '';
            files.forEach(f => {
                const item = document.createElement('a');
                item.className = 'file-browser-item';
                item.href = safeUrl(resolveUrl(f.url));
                item.target = '_blank';
                item.rel = 'noopener';
                const time = new Date(f.timestamp).toLocaleString();
                item.innerHTML = `
                    <div class="file-icon">${getFileIcon(f.mime_type)}</div>
                    <div class="file-info">
                        <div class="file-name">${escapeHtml(f.filename || 'file')}</div>
                        <div class="file-size">${escapeHtml(f.sender)} · ${formatFileSize(f.size || 0)} · ${escapeHtml(time)}</div>
                    </div>
                `;
                list.appendChild(item);
            });
        })
        .catch(() => {
            list.innerHTML = '<p class="hint">Failed to load files — check the app log.</p>';
        });
}

function closeFileBrowser() {
    const modal = document.getElementById('filesModal');
    if (modal) modal.classList.add('hidden');
}

function openPinnedMessages() {
    const modal = document.getElementById('pinnedModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    loadPinnedMessages();
}

function closePinnedMessages() {
    const modal = document.getElementById('pinnedModal');
    if (modal) modal.classList.add('hidden');
}

// Re-fetched fresh every time it's needed (opening the panel, or a
// live 'message_pinned'/'message_unpinned' event arriving while it's
// already open — see setMessagePinnedState()) rather than maintained
// as a second, separately-updated list, the same reasoning
// openMoveChannelPicker() already documents for reading the channel
// sidebar fresh instead of caching it.
function loadPinnedMessages() {
    const list = document.getElementById('pinnedList');
    if (!list) return;
    list.innerHTML = '<p class="hint">Loading…</p>';
    fetch(apiUrl(`/api/pinned?channel=${currentChannel}`))
        .then(r => r.json())
        .then(pins => {
            if (!pins.length) {
                list.innerHTML = '<p class="hint">No pinned messages in this channel yet — use 📌 on a message to pin it.</p>';
                return;
            }
            list.innerHTML = '';
            pins.forEach(p => {
                const item = document.createElement('div');
                item.className = 'search-result pinned-result';
                const time = new Date(p.timestamp).toLocaleString();
                item.innerHTML = `
                    <div class="search-result-meta">
                        <strong>${escapeHtml(p.sender)}</strong> · ${escapeHtml(time)}
                        <button class="pinned-unpin-btn" title="Unpin">✕</button>
                    </div>
                    <div class="search-result-content">${escapeHtml(p.summary)}</div>
                `;
                // The unpin button's own click is handled separately
                // (and stopped from bubbling) so it doesn't also trigger
                // the row's jump-to-message click just below.
                item.querySelector('.pinned-unpin-btn').addEventListener('click', (e) => {
                    e.stopPropagation();
                    unpinMessage(p.id);
                });
                item.addEventListener('click', () => jumpToPinnedMessage(p.id));
                list.appendChild(item);
            });
        })
        .catch(() => {
            list.innerHTML = '<p class="hint">Failed to load pinned messages — check the app log.</p>';
        });
}

function jumpToPinnedMessage(messageId) {
    closePinnedMessages();
    jumpToMessage(currentChannel, messageId);
}

// --- Calendar ---
// Fetches its dropdowns fresh every time the modal opens rather than
// caching them client-side — calendars and channels can both change
// between opens, and this form is opened rarely enough (compared to,
// say, the emoji picker) that the extra round-trip isn't worth
// optimizing away.
function openCalendarModal() {
    const modal = document.getElementById('calendarModal');
    if (!modal) return;
    modal.classList.remove('hidden');

    // Reset to a blank, timed (non-all-day) event every time it opens,
    // rather than leaving whatever was last typed — this form is for
    // adding one specific thing and closing, not something you'd want
    // to reopen mid-edit.
    document.getElementById('calEventTitle').value = '';
    document.getElementById('calEventLocation').value = '';
    document.getElementById('calEventDescription').value = '';
    document.getElementById('calEventAllDay').checked = false;
    document.getElementById('calEventStartDateTime').value = '';
    document.getElementById('calEventEndDateTime').value = '';
    document.getElementById('calEventStartDate').value = '';
    document.getElementById('calEventEndDate').value = '';
    toggleCalendarAllDay();
    const status = document.getElementById('calendarEventStatus');
    if (status) status.classList.add('hidden');

    const calSelect = document.getElementById('calEventCalendar');
    calSelect.innerHTML = '<option value="">Loading calendars…</option>';
    fetch(apiUrl('/api/calendars'))
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                calSelect.innerHTML = `<option value="">${escapeHtml(data.error)}</option>`;
                return;
            }
            const calendars = data.calendars || [];
            if (calendars.length === 0) {
                calSelect.innerHTML = '<option value="">No calendars found in Home Assistant</option>';
                return;
            }
            calSelect.innerHTML = calendars.map(c =>
                `<option value="${escapeHtml(c.entity_id)}">${escapeHtml(c.name)}</option>`
            ).join('');
        })
        .catch(() => {
            calSelect.innerHTML = '<option value="">Couldn\'t load calendars — try again</option>';
        });

    const channelSelect = document.getElementById('calEventChannelSelect');
    channelSelect.innerHTML = '<option value="">Loading channels…</option>';
    fetch(apiUrl('/api/channels'))
        .then(r => r.json())
        .then(channels => {
            channelSelect.innerHTML = (channels || []).map(ch =>
                `<option value="${escapeHtml(ch.slug)}"${ch.slug === currentChannel ? ' selected' : ''}>${escapeHtml(ch.icon)} ${escapeHtml(ch.name)}</option>`
            ).join('');
        })
        .catch(() => {
            channelSelect.innerHTML = '<option value="">Couldn\'t load channels</option>';
        });
}

function closeCalendarModal() {
    const modal = document.getElementById('calendarModal');
    if (modal) modal.classList.add('hidden');
}

function toggleCalendarAllDay() {
    const allDay = document.getElementById('calEventAllDay').checked;
    document.getElementById('calEventTimedFields').classList.toggle('hidden', allDay);
    document.getElementById('calEventAllDayFields').classList.toggle('hidden', !allDay);
}

// datetime-local inputs give "2026-08-18T14:00" — Home Assistant's
// calendar.create_event wants "2026-08-18 14:00:00" (a space instead of
// "T", plus explicit seconds).
function formatDateTimeLocalForHa(value) {
    if (!value) return '';
    return value.replace('T', ' ') + ':00';
}

function submitCalendarEvent() {
    const title = document.getElementById('calEventTitle').value.trim();
    const allDay = document.getElementById('calEventAllDay').checked;
    const location = document.getElementById('calEventLocation').value.trim();
    const description = document.getElementById('calEventDescription').value.trim();
    const entity_id = document.getElementById('calEventCalendar').value;
    const channel = document.getElementById('calEventChannelSelect').value;

    if (!title) {
        alert('Give the appointment a title.');
        return;
    }
    if (!entity_id) {
        alert('Choose a calendar.');
        return;
    }

    let start, end;
    if (allDay) {
        start = document.getElementById('calEventStartDate').value;
        end = document.getElementById('calEventEndDate').value;
        if (!start) {
            alert('Choose a start date.');
            return;
        }
    } else {
        start = formatDateTimeLocalForHa(document.getElementById('calEventStartDateTime').value);
        end = formatDateTimeLocalForHa(document.getElementById('calEventEndDateTime').value);
        if (!start || !end) {
            alert('Choose a start and end time.');
            return;
        }
    }

    fetch(apiUrl('/api/calendar/create-event'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, all_day: allDay, start, end, location, description, entity_id, channel })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            closeCalendarModal();
            // Refreshes the sidebar panel immediately rather than
            // waiting for its own periodic/manual refresh — we know
            // exactly when something just got added, no reason to make
            // the person go find the refresh button themselves.
            loadUpcomingEvents();
        })
        .catch(() => alert("Couldn't add that to the calendar. Please try again."));
}

// Renders the "Upcoming" panel at the bottom of the member list — real
// Home Assistant calendar events (from every calendar, not just what's
// come through this app), sorted by when they actually happen.
// --- Mention badges ---
// Shows, per channel, how many @mentions are still unread there — a
// small red count next to the channel name, matching the visual
// language of the jump-to-bottom button's own badge. The count itself
// lives server-side (see api_unread_mention_counts()/mark-read), not
// just tracked in memory here, so it survives a reload and isn't lost
// if a mention happened while this device wasn't even connected.

function refreshMentionBadges() {
    // Cache-busted the same way loadUpcomingEvents() is, and arguably
    // more important here: this runs on a 30-second timer hitting the
    // exact same URL every time. If anything along the way (HA's
    // ingress layer has a known history here) ever decided to cache
    // that URL's response, every single poll after the first would
    // silently keep re-serving the same stale answer — the entire
    // point of polling for freshness, defeated.
    fetch(apiUrl(`/api/mentions/unread-counts?_=${Date.now()}`))
        .then(r => r.json())
        .then(counts => {
            if (counts.error) return; // not accessed through HA, or similar — just leave badges as they are
            document.querySelectorAll('[data-mention-badge]').forEach(badge => {
                const channel = badge.dataset.mentionBadge;
                const count = counts[channel] || 0;
                if (count > 0) {
                    badge.textContent = count > 9 ? '9+' : String(count);
                    badge.classList.remove('hidden');
                } else {
                    badge.classList.add('hidden');
                }
            });
        })
        .catch(() => {}); // badges just don't update this round — not worth surfacing an error for
}

// Bold channel name for "something new happened here" — deliberately a
// separate, plainer signal from the numbered mention badge above,
// matching how Discord/Slack keep "unread" and "you were mentioned"
// visually distinct rather than conflating them into one indicator.
function refreshUnreadChannelIndicators() {
    // Same cache-busting reasoning as refreshMentionBadges() just above
    // — this runs on the same timer, hitting the same URL repeatedly.
    fetch(apiUrl(`/api/channels/unread-status?_=${Date.now()}`))
        .then(r => r.json())
        .then(unreadChannels => {
            if (!Array.isArray(unreadChannels)) return;
            const unreadSet = new Set(unreadChannels);
            document.querySelectorAll('.channel[data-channel]').forEach(el => {
                el.classList.toggle('has-unread', unreadSet.has(el.dataset.channel));
            });
        })
        .catch(() => {});
}

// The single entry point every touchpoint (page load, channel switch,
// the periodic poll, a live message in the active channel) should call
// — keeps mention badges and the general unread indicator refreshing
// together in lockstep rather than needing two calls wired in
// everywhere.
function refreshChannelIndicators() {
    refreshMentionBadges();
    refreshUnreadChannelIndicators();
}

function markChannelRead(channel) {
    if (!channel) return;
    // Updated immediately rather than waiting on the request to
    // complete — nothing about "you're looking at this channel right
    // now" needs to wait on a round-trip to feel correct. Covers both
    // indicators since the one server call now clears both (see
    // mark_channel_read() server-side).
    const badge = document.querySelector(`[data-mention-badge="${CSS.escape(channel)}"]`);
    if (badge) badge.classList.add('hidden');
    const channelEl = document.querySelector(`.channel[data-channel="${CSS.escape(channel)}"]`);
    if (channelEl) channelEl.classList.remove('has-unread');

    fetch(apiUrl('/api/mentions/mark-read'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel })
    }).catch(() => {});
}

function loadUpcomingEvents() {
    const list = document.getElementById('upcomingEventsList');
    if (!list) return; // panel isn't rendered at all when calendar_enabled is false

    // The server already sends Cache-Control: no-store on this response,
    // but that's not always enough — Home Assistant's ingress iframe
    // layer has a history of not reliably honoring cache-control headers
    // for in-page fetches (see set_cache_headers() server-side). A
    // timestamp query param makes every request URL unique instead, so
    // there's simply nothing for any cache in that path to match against,
    // regardless of whether it's respecting headers correctly. This used
    // to also set the fetch-level `cache: 'no-store'` option on top —
    // removed after it turned out to make things worse rather than
    // better on at least one real session (this panel, and avatars in
    // the message list, stopped loading at all rather than just being
    // stale). The URL uniqueness alone is doing the actual work here.
    fetch(apiUrl(`/api/calendar/upcoming?_=${Date.now()}`))
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                list.innerHTML = `<p class="settings-hint">${escapeHtml(data.error)}</p>`;
                return;
            }
            const events = data.events || [];
            if (events.length === 0) {
                list.innerHTML = '<p class="settings-hint">Nothing on the calendar yet.</p>';
                return;
            }
            list.innerHTML = events.map(buildUpcomingEventItemHtml).join('');
        })
        .catch(() => {
            list.innerHTML = '<p class="settings-hint">Couldn\'t load the calendar.</p>';
        });
}

function buildUpcomingEventItemHtml(event) {
    const startDate = new Date(event.all_day ? event.start + 'T00:00:00' : event.start.replace(' ', 'T'));
    const month = startDate.toLocaleDateString(undefined, { month: 'short' });
    const day = startDate.getDate();

    let metaParts = [];
    if (event.all_day) {
        metaParts.push('All day');
    } else {
        metaParts.push(startDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
    }
    metaParts.push(event.calendar_name);
    if (event.added_by) metaParts.push(`Added by ${event.added_by}`);

    return `
        <div class="upcoming-event-item" data-event-payload="${escapeHtml(JSON.stringify(event))}" role="button" tabindex="0" title="${escapeHtml(event.title)}${event.location ? ' — ' + escapeHtml(event.location) : ''}">
            <div class="upcoming-event-date">
                <span class="month">${escapeHtml(month)}</span>
                <span class="day">${day}</span>
            </div>
            <div class="upcoming-event-details">
                <div class="upcoming-event-title">${escapeHtml(event.title)}</div>
                <div class="upcoming-event-meta">${escapeHtml(metaParts.join(' · '))}</div>
            </div>
        </div>
    `;
}

// Shared by the calendar_event message card and the details modal —
// the richer of the two "when" formats already in this app (weekday +
// month + day, plus a time range for anything that isn't all-day).
// buildUpcomingEventItemHtml() intentionally keeps its own, more
// compact month/day format instead of this one — that's a deliberate
// difference for the tight sidebar list, not something worth unifying.
function formatEventWhen(event) {
    let when = '';
    if (event.all_day && event.start) {
        const startDate = new Date(event.start + 'T00:00:00');
        when = startDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        if (event.end) {
            const endDateExclusive = new Date(event.end + 'T00:00:00');
            const lastDay = new Date(endDateExclusive.getTime() - 86400000);
            if (lastDay.getTime() !== startDate.getTime()) {
                when += ' – ' + lastDay.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
            }
        }
    } else if (event.start) {
        const start = new Date(event.start.replace(' ', 'T'));
        when = start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
            + ' · ' + start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        if (event.end) {
            const end = new Date(event.end.replace(' ', 'T'));
            when += ' – ' + end.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        }
    }
    return when;
}

// The client-side counterpart to summarize_message_for_notification()
// server-side — kept as its own function rather than shared, since
// this one runs for every message as it's rendered (any message might
// later get replied to), while the server-side version only runs once,
// at reply-send time. Deliberately mirrors the same logic/thresholds
// so a reply's preview reads the same whether it was just typed or
// loaded from history.
function summarizeMessageForReply(data, msgType) {
    if (msgType === 'calendar_event') {
        let event;
        try {
            event = JSON.parse(data.content);
        } catch (e) {
            return 'Added a calendar event';
        }
        const when = formatEventWhen(event);
        const title = event.title || 'Untitled event';
        return when ? `📅 ${title} — ${when}` : `📅 ${title}`;
    }
    if (msgType === 'poll') {
        try {
            return `📊 Poll: ${JSON.parse(data.content).question}`;
        } catch (e) {
            return 'Started a poll';
        }
    }
    const content = stripFormatting(data.content || '');
    if (content) {
        return content.length <= 200 ? content : content.slice(0, 197) + '…';
    }
    if (msgType === 'gif') return 'Sent a GIF';
    if (msgType === 'image') return 'Sent a photo';
    if (msgType === 'video') return 'Sent a video';
    if (msgType === 'voice') return 'Sent a voice message';
    if (msgType === 'file') {
        const name = data.file?.filename || data.file_name;
        return name ? `Shared ${name}` : 'Shared a file';
    }
    return 'Sent a message';
}

// Details modal shared by both places a calendar event can be clicked
// — the calendar_event card in the message feed, and an entry in the
// Upcoming panel — since both hand it a plain object with the same
// core shape (title/start/end/all_day/location, and where available,
// entity_id/calendar_name/description/added_by). Fields that aren't
// present (older calendar_event messages posted before this was added,
// for instance) are simply omitted from the rendered rows rather than
// showing an empty placeholder.
function openCalendarEventDetails(event) {
    const modal = document.getElementById('calendarEventDetailsModal');
    const content = document.getElementById('calendarEventDetailsContent');
    if (!modal || !content) return;

    const when = formatEventWhen(event);
    const rows = [];
    if (when) rows.push({ icon: '🕐', text: when });
    if (event.location) rows.push({ icon: '📍', text: event.location });
    if (event.calendar_name) rows.push({ icon: '📅', text: event.calendar_name });
    if (event.added_by) rows.push({ icon: '👤', text: `Added by ${event.added_by}` });

    content.innerHTML = `
        <div class="calendar-event-details-title">${escapeHtml(event.title || 'Untitled event')}</div>
        ${rows.map(r => `<div class="calendar-event-details-row"><span>${r.icon}</span><span>${escapeHtml(r.text)}</span></div>`).join('')}
        ${event.description ? `<div class="calendar-event-details-description">${escapeHtml(event.description)}</div>` : ''}
    `;
    modal.classList.remove('hidden');
}

function closeCalendarEventDetails() {
    const modal = document.getElementById('calendarEventDetailsModal');
    if (modal) modal.classList.add('hidden');
}

// Delegated rather than an inline onclick — both card types already
// carry their full data in a data-event-payload attribute (see
// buildCalendarEventHtml() and buildUpcomingEventItemHtml()), so a
// single document-level listener can open the same modal for either,
// the same pattern .reaction pills already use elsewhere in this app.
document.addEventListener('click', (e) => {
    const target = e.target.closest('.calendar-event-card, .upcoming-event-item');
    if (!target) return;
    const payload = target.dataset.eventPayload;
    if (!payload) return;
    try {
        openCalendarEventDetails(JSON.parse(payload));
    } catch (err) {}
});

// Shared by both the initial render (a history-loaded message that
// already has a preview attached) and the live 'link_preview_ready'
// socket handler (patching one onto a message already on-screen) — one
// function so the actual markup can't drift between those two paths.
function buildLinkPreviewHtml(preview) {
    if (!preview) return '';
    const safeHref = safeUrl(preview.url);
    if (preview.failed) {
        // A real link was found and an attempt was genuinely made to
        // preview it — this is deliberately styled as the same card
        // shape a successful preview would be (rather than, say, small
        // italic text), so a failed attempt still reads as "this link
        // was noticed and something was tried," not as if the feature
        // silently skipped it. Still a real link to the original page —
        // a failed preview fetch (blocked, timed out, etc.) doesn't
        // mean the page itself is unreachable for an actual browser.
        // The label doesn't guess why: a timeout, a site refusing the
        // request and a page with nothing to show all end up here.
        return `
            <a href="${safeHref}" target="_blank" rel="noopener noreferrer nofollow" class="link-preview-card link-preview-failed" onclick="event.stopPropagation()">
                <div class="link-preview-body">
                    <div class="link-preview-title">🔗 No preview available</div>
                </div>
            </a>
        `;
    }
    if (!preview.title) return '';
    return `
        <a href="${safeHref}" target="_blank" rel="noopener noreferrer nofollow" class="link-preview-card" onclick="event.stopPropagation()">
            ${preview.image ? `<img class="link-preview-image" src="${safeUrl(preview.image)}" alt="" loading="lazy">` : ''}
            <div class="link-preview-body">
                ${preview.site_name ? `<div class="link-preview-site">${escapeHtml(preview.site_name)}</div>` : ''}
                <div class="link-preview-title">${escapeHtml(preview.title)}</div>
                ${preview.description ? `<div class="link-preview-description">${escapeHtml(preview.description)}</div>` : ''}
            </div>
        </a>
    `;
}

// Renders a calendar_event message's JSON payload (see
// api_create_calendar_event() server-side) as a small card rather than
// a wall of text. Falls back to plain escaped text if the payload isn't
// valid JSON for any reason — old/corrupted data should never crash
// the message list, just look a little plainer.
function buildCalendarEventHtml(content) {
    let event;
    try {
        event = JSON.parse(content);
    } catch (e) {
        return `<div class="message-text">${escapeHtml(content || '')}</div>`;
    }

    const title = event.title || 'Untitled event';
    const when = formatEventWhen(event);

    // The raw payload is round-tripped back out through a data
    // attribute (HTML-escaped, same as any other user-influenced value
    // going into an attribute) rather than interpolated into an
    // onclick="..." string — a title or location containing a quote
    // could otherwise break out of the attribute. openCalendarEventDetails()
    // is wired up via delegated click listener, not an inline handler,
    // matching how .reaction pills already work in this app.
    return `
        <div class="calendar-event-card" data-event-payload="${escapeHtml(content)}" role="button" tabindex="0">
            <div class="calendar-event-icon">📅</div>
            <div>
                <div class="calendar-event-title">${escapeHtml(title)}</div>
                ${when ? `<div class="calendar-event-when">${escapeHtml(when)}</div>` : ''}
                ${event.location ? `<div class="calendar-event-location">📍 ${escapeHtml(event.location)}</div>` : ''}
            </div>
        </div>
    `;
}

// ---- Voice messages ----
// Hold the mic button to record, let go to send, or slide well away from
// it before letting go to cancel. Recorded with MediaRecorder and sent
// through the same /api/upload route as any attachment.
const VOICE_MIN_MS = 600;
const VOICE_MAX_MS = 5 * 60 * 1000;
const VOICE_CANCEL_DISTANCE_PX = 80;
const VOICE_HOLD_HINT = 'Hold the mic button to record, then let go to send.';
// Chrome/Firefox/Android record WebM/Opus; Safari and the iOS app only
// record MP4/AAC.
const VOICE_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];
let voiceRecording = null;
let voiceHintTimer = null;

function initVoiceRecording() {
    const btn = document.getElementById('micBtn');
    if (!btn) return;
    btn.addEventListener('contextmenu', e => e.preventDefault());
    btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        startVoiceRecording();
    });
    btn.addEventListener('pointermove', (e) => {
        if (voiceRecording) updateVoiceCancelState(e);
    });
    btn.addEventListener('pointerup', (e) => {
        if (!voiceRecording) return;
        updateVoiceCancelState(e);
        finishVoiceRecording(!voiceRecording.cancelArmed);
    });
    btn.addEventListener('pointercancel', () => finishVoiceRecording(false));
    // Keyboard: hold Space or Enter on the focused button.
    btn.addEventListener('keydown', (e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
            e.preventDefault();
            startVoiceRecording();
        } else if (e.key === 'Escape') {
            finishVoiceRecording(false);
        }
    });
    btn.addEventListener('keyup', (e) => {
        if (e.key === ' ' || e.key === 'Enter') finishVoiceRecording(true);
    });
}

async function startVoiceRecording() {
    if (voiceRecording) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        alert(window.isSecureContext
            ? "This browser can't record audio."
            : 'Voice messages need Home Assistant to be opened over HTTPS. Browsers only allow microphone access on secure connections.');
        return;
    }
    const btn = document.getElementById('micBtn');
    const rect = btn.getBoundingClientRect();
    const state = {
        originX: rect.left + rect.width / 2,
        originY: rect.top + rect.height / 2,
        released: false,
        cancelArmed: false,
        chunks: [],
    };
    voiceRecording = state;

    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
        voiceRecording = null;
        alert(err && err.name === 'NotAllowedError'
            ? 'Microphone access is blocked. Allow it in your browser or Home Assistant app settings to send voice messages.'
            : "Couldn't access a microphone.");
        return;
    }
    // Let go before the microphone was ready (a quick tap, or while
    // answering the permission prompt the first time): nothing to send.
    if (state.released) {
        stream.getTracks().forEach(t => t.stop());
        voiceRecording = null;
        showVoiceHint(VOICE_HOLD_HINT);
        return;
    }

    const mimeType = VOICE_MIME_TYPES.find(t => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorder.addEventListener('dataavailable', (ev) => {
        if (ev.data && ev.data.size) state.chunks.push(ev.data);
    });
    state.stream = stream;
    state.recorder = recorder;
    recorder.start();
    state.startedAt = Date.now();
    btn.classList.add('recording');
    renderVoiceRecordingBar();
    state.timer = setInterval(() => {
        if (Date.now() - state.startedAt >= VOICE_MAX_MS) {
            finishVoiceRecording(true);
        } else {
            renderVoiceRecordingBar();
        }
    }, 250);
}

function updateVoiceCancelState(e) {
    const state = voiceRecording;
    if (!state) return;
    const distance = Math.hypot(e.clientX - state.originX, e.clientY - state.originY);
    state.cancelArmed = distance > VOICE_CANCEL_DISTANCE_PX;
    if (state.recorder) renderVoiceRecordingBar();
}

function finishVoiceRecording(send) {
    const state = voiceRecording;
    if (!state) return;
    if (!state.recorder) {
        // Still waiting on the microphone; startVoiceRecording() cleans up.
        state.released = true;
        return;
    }
    voiceRecording = null;
    clearInterval(state.timer);
    document.getElementById('micBtn').classList.remove('recording');
    hideVoiceRecordingBar();
    const durationMs = Date.now() - state.startedAt;

    state.recorder.addEventListener('stop', () => {
        state.stream.getTracks().forEach(t => t.stop());
        if (!send) {
            showVoiceHint('Voice message cancelled.');
            return;
        }
        if (durationMs < VOICE_MIN_MS) {
            showVoiceHint(VOICE_HOLD_HINT);
            return;
        }
        const type = state.recorder.mimeType || 'audio/webm';
        uploadVoiceMessage(new Blob(state.chunks, { type }), type);
    }, { once: true });
    state.recorder.stop();
}

function renderVoiceRecordingBar() {
    const bar = document.getElementById('voiceRecordingBar');
    const text = document.getElementById('voiceRecordingText');
    const state = voiceRecording;
    if (!bar || !text || !state) return;
    clearTimeout(voiceHintTimer);
    const seconds = Math.floor((Date.now() - state.startedAt) / 1000);
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    text.textContent = state.cancelArmed
        ? `${clock} · Let go to cancel`
        : `Recording ${clock} · slide away to cancel`;
    bar.classList.toggle('voice-recording-cancel', state.cancelArmed);
    bar.classList.remove('voice-recording-hint');
    bar.classList.remove('hidden');
}

function hideVoiceRecordingBar() {
    const bar = document.getElementById('voiceRecordingBar');
    if (bar) bar.classList.add('hidden');
}

function showVoiceHint(message) {
    const bar = document.getElementById('voiceRecordingBar');
    const text = document.getElementById('voiceRecordingText');
    if (!bar || !text) return;
    text.textContent = message;
    bar.classList.remove('voice-recording-cancel');
    bar.classList.add('voice-recording-hint');
    bar.classList.remove('hidden');
    clearTimeout(voiceHintTimer);
    voiceHintTimer = setTimeout(hideVoiceRecordingBar, 2500);
}

function uploadVoiceMessage(blob, mimeType) {
    const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
    const formData = new FormData();
    formData.append('file', blob, `voice-message.${ext}`);
    // Captured now so switching channels mid-upload still posts it where
    // it was recorded.
    const channel = currentChannel;
    fetch(apiUrl('/api/upload'), { method: 'POST', body: formData })
        .then(r => r.json())
        .then(data => {
            if (!data.success) {
                alert("Couldn't send the voice message: " + (data.error || 'upload failed'));
                return;
            }
            const msgData = { content: '', channel, type: 'voice', file: data };
            if (replyContext && channel === currentChannel) {
                msgData.reply_to_id = replyContext.id;
                cancelReply();
            }
            socket.emit('send_message', msgData);
        })
        .catch(() => alert("Couldn't send the voice message. Check your connection and try again."));
}

// Chrome's MediaRecorder writes WebM files with no duration in the
// header, so the player shows 0:00 and can't seek until it has played
// through once. Seeking far past the end makes it work out the real
// length. Media events don't bubble, hence the capture listener.
document.addEventListener('loadedmetadata', (e) => {
    const audio = e.target;
    if (!(audio instanceof HTMLAudioElement) || !audio.closest('.voice-message')) return;
    if (audio.duration !== Infinity) return;
    const onDurationChange = () => {
        if (audio.duration === Infinity) return;
        audio.removeEventListener('durationchange', onDurationChange);
        audio.currentTime = 0;
    };
    audio.addEventListener('durationchange', onDurationChange);
    audio.currentTime = 1e101;
}, true);

// Only one voice message plays at a time.
document.addEventListener('play', (e) => {
    if (!(e.target instanceof HTMLAudioElement)) return;
    document.querySelectorAll('.voice-message audio').forEach(a => {
        if (a !== e.target) a.pause();
    });
}, true);

// ---- Polls ----
// A poll message's content is a JSON payload ({question, options,
// multiple}, see validate_poll() server-side); votes arrive separately as
// {option_index: [{id, name}]} on the message itself (poll_votes) and in
// every 'poll_updated' event.
const POLL_MAX_OPTIONS = 10;

function buildPollHtml(messageId, content, votes) {
    let poll;
    try {
        poll = JSON.parse(content);
    } catch (e) {
        poll = null;
    }
    if (!poll || !Array.isArray(poll.options)) {
        return `<div class="message-text">${escapeHtml(content || '')}</div>`;
    }
    votes = votes || {};
    const voterIds = new Set();
    Object.values(votes).forEach(list => list.forEach(v => voterIds.add(v.id)));
    const totalVoters = voterIds.size;

    const optionsHtml = poll.options.map((option, i) => {
        const optionVotes = votes[i] || [];
        const mine = optionVotes.some(v => v.id === window.AUTO_CHAT_USER_ID);
        const percent = totalVoters ? Math.round(optionVotes.length / totalVoters * 100) : 0;
        const names = optionVotes.map(v => v.name).join(', ');
        return `
            <button type="button" class="poll-option${mine ? ' poll-option-mine' : ''}" data-poll-id="${Number(messageId)}" data-option-index="${i}" aria-pressed="${mine}">
                <span class="poll-option-bar" style="width: ${percent}%"></span>
                <span class="poll-option-marker${poll.multiple ? ' poll-option-marker-multi' : ''}">${mine ? '✓' : ''}</span>
                <span class="poll-option-body">
                    <span class="poll-option-label">${escapeHtml(option)}</span>
                    ${names ? `<span class="poll-option-voters">${escapeHtml(names)}</span>` : ''}
                </span>
                <span class="poll-option-count">${optionVotes.length}</span>
            </button>
        `;
    }).join('');

    const votedText = totalVoters === 0 ? 'No votes yet'
        : totalVoters === 1 ? '1 person voted' : `${totalVoters} people voted`;
    return `
        <div class="poll-card">
            <div class="poll-question">📊 ${escapeHtml(poll.question || '')}</div>
            <div class="poll-options">${optionsHtml}</div>
            <div class="poll-footer">${votedText} · ${poll.multiple ? 'Choose any' : 'Choose one'}</div>
        </div>
    `;
}

function updatePollVotes(messageId, votes) {
    const messageEl = document.querySelector(`.message[data-id="${Number(messageId)}"]`);
    const card = messageEl && messageEl.querySelector('.poll-card');
    if (!card) return;
    card.outerHTML = buildPollHtml(messageId, messageEl.dataset.rawContent, votes);
}

document.addEventListener('click', (e) => {
    const option = e.target.closest('.poll-option');
    if (!option || !socket) return;
    socket.emit('poll_vote', {
        message_id: Number(option.dataset.pollId),
        option_index: Number(option.dataset.optionIndex),
    });
});

function addPollOptionInput(value = '') {
    const list = document.getElementById('pollOptions');
    if (!list || list.children.length >= POLL_MAX_OPTIONS) return;
    const row = document.createElement('div');
    row.className = 'poll-option-input-row';
    row.innerHTML = `
        <input type="text" class="settings-select poll-option-input" maxlength="100" placeholder="Option ${list.children.length + 1}">
        <button type="button" class="poll-option-remove" title="Remove option" onclick="removePollOptionInput(this)">×</button>
    `;
    row.querySelector('input').value = value;
    list.appendChild(row);
    refreshPollOptionInputs();
}

function removePollOptionInput(button) {
    const list = document.getElementById('pollOptions');
    if (!list || list.children.length <= 2) return;
    button.closest('.poll-option-input-row').remove();
    refreshPollOptionInputs();
}

// Keeps the placeholders numbered, at least two rows without a remove
// button, and the add button hidden once the option limit is reached.
function refreshPollOptionInputs() {
    const list = document.getElementById('pollOptions');
    const rows = Array.from(list.children);
    rows.forEach((row, i) => {
        row.querySelector('input').placeholder = `Option ${i + 1}`;
        row.querySelector('.poll-option-remove').classList.toggle('hidden', rows.length <= 2);
    });
    const addBtn = document.getElementById('pollAddOption');
    if (addBtn) addBtn.classList.toggle('hidden', rows.length >= POLL_MAX_OPTIONS);
}

function openPollModal() {
    const modal = document.getElementById('pollModal');
    if (!modal) return;
    document.getElementById('pollQuestion').value = '';
    document.getElementById('pollMultiple').checked = false;
    document.getElementById('pollOptions').innerHTML = '';
    addPollOptionInput();
    addPollOptionInput();
    modal.classList.remove('hidden');
    document.getElementById('pollQuestion').focus();
}

function closePollModal() {
    const modal = document.getElementById('pollModal');
    if (modal) modal.classList.add('hidden');
}

function submitPoll() {
    const question = document.getElementById('pollQuestion').value.trim();
    const options = Array.from(document.querySelectorAll('#pollOptions .poll-option-input'))
        .map(input => input.value.trim())
        .filter(Boolean);
    const distinct = new Set(options.map(o => o.toLowerCase()));
    if (!question) {
        alert('Give the poll a question.');
        return;
    }
    if (distinct.size < 2) {
        alert('A poll needs at least two different options.');
        return;
    }
    if (distinct.size !== options.length) {
        alert('Two of the options are the same.');
        return;
    }
    socket.emit('create_poll', {
        channel: currentChannel,
        question,
        options,
        multiple: document.getElementById('pollMultiple').checked,
    });
    closePollModal();
}

function switchSettingsTab(tab) {
    document.querySelectorAll('.settings-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tab);
    });
    document.querySelectorAll('.settings-panel').forEach(p => {
        p.classList.toggle('active', p.id === `settingsPanel-${tab}`);
    });
    if (tab === 'emojis') loadCustomEmojiList();
    // Without this, switching to Channels after the modal's initial
    // open (which only ever runs once, in openMySettings()) left both
    // the channel list and the category dropdown permanently stuck on
    // whatever they showed the very first time — including "Loading
    // categories…" forever if that first load happened to be slow or
    // failed.
    if (tab === 'channels') loadChannelsSettings();
}

// ===== Optional Christmas theme =====
// A per-person choice, saved in this browser under the person's user id
// for the same shared-tablet reason as the drafts above. The inline
// script in index.html's <head> applies it before the page paints; these
// keep it in step when it's switched in Settings.
function holidayStorageKey(name) {
    return `${name}:${window.AUTO_CHAT_USER_ID || ''}`;
}

function isChristmasThemeOn() {
    return document.documentElement.getAttribute('data-holiday') === 'christmas';
}

function isHolidaySnowOn() {
    return document.documentElement.getAttribute('data-snow') !== 'off';
}

function setChristmasTheme(on) {
    const root = document.documentElement;
    if (on) root.setAttribute('data-holiday', 'christmas');
    else root.removeAttribute('data-holiday');
    try {
        if (on) localStorage.setItem(holidayStorageKey('holidayTheme'), 'christmas');
        else localStorage.removeItem(holidayStorageKey('holidayTheme'));
    } catch (e) { /* storage blocked: still applies until reload */ }
    syncHolidaySettings();
    renderHolidaySnow();
}

function setChristmasSnow(on) {
    const root = document.documentElement;
    if (on) root.removeAttribute('data-snow');
    else root.setAttribute('data-snow', 'off');
    try {
        if (on) localStorage.removeItem(holidayStorageKey('holidaySnow'));
        else localStorage.setItem(holidayStorageKey('holidaySnow'), 'off');
    } catch (e) { /* storage blocked */ }
    renderHolidaySnow();
}

function syncHolidaySettings() {
    const theme = document.getElementById('christmasThemeToggle');
    const snow = document.getElementById('christmasSnowToggle');
    const snowRow = document.getElementById('christmasSnowRow');
    const on = isChristmasThemeOn();
    if (theme) theme.checked = on;
    if (snow) {
        snow.checked = isHolidaySnowOn();
        snow.disabled = !on;
    }
    if (snowRow) snowRow.style.opacity = on ? '' : '0.5';
}

// Adds or removes the snow layer. The flakes are plain spans animated
// by CSS (see .holiday-snow in style.css), each with its own random
// position, size, speed and sway so they don't fall in lockstep.
function renderHolidaySnow() {
    const existing = document.getElementById('holidaySnow');
    const want = isChristmasThemeOn() && isHolidaySnowOn();
    if (!want) {
        if (existing) existing.remove();
        return;
    }
    if (existing) return;
    const layer = document.createElement('div');
    layer.id = 'holidaySnow';
    layer.className = 'holiday-snow';
    layer.setAttribute('aria-hidden', 'true');
    const count = window.innerWidth < 600 ? 24 : 40;
    for (let i = 0; i < count; i++) {
        const flake = document.createElement('span');
        const size = 2 + Math.random() * 4;
        const duration = 9 + Math.random() * 10;
        flake.style.left = `${Math.random() * 100}%`;
        flake.style.width = `${size}px`;
        flake.style.height = `${size}px`;
        flake.style.opacity = (0.5 + Math.random() * 0.45).toFixed(2);
        flake.style.animationDuration = `${duration.toFixed(1)}s`;
        // A negative delay starts each flake part-way down, so the screen
        // isn't empty for the first few seconds.
        flake.style.animationDelay = `${(-Math.random() * duration).toFixed(1)}s`;
        flake.style.setProperty('--sway', `${Math.round(Math.random() * 60 - 30)}px`);
        layer.appendChild(flake);
    }
    document.body.appendChild(layer);
}

document.addEventListener('DOMContentLoaded', () => {
    syncHolidaySettings();
    renderHolidaySnow();
});

function openMySettings() {
    const modal = document.getElementById('settingsModal');
    if (modal) modal.classList.remove('hidden');

    // Always open on the Profile tab rather than remembering whichever
    // tab was open last — predictable beats clever here, and the other
    // tabs are one click away regardless.
    switchSettingsTab('profile');
    syncHolidaySettings();

    fetch(apiUrl('/api/me'))
        .then(r => r.json())
        .then(me => {
            const input = document.getElementById('myAliasInput');
            const hint = document.getElementById('myHaNameHint');
            if (input) input.value = me.alias || '';
            if (hint) hint.textContent = `(your Home Assistant name is "${me.ha_name}")`;
            setAvatarPreview(me.avatar_url);
            fillMyProfileDetails(me);
        })
        .catch(() => {});

    loadNotifySettings();
    loadChannelsSettings();
}

function loadNotifySettings() {
    const select = document.getElementById('notifyServiceSelect');
    const channelList = document.getElementById('notifyChannelList');
    const status = document.getElementById('notifySaveStatus');
    if (!select || !channelList) return;

    if (status) status.classList.add('hidden');
    const missing = document.getElementById('notifyMissingDevice');
    if (missing) missing.classList.add('hidden');
    select.innerHTML = '<option value="">Loading devices…</option>';
    channelList.innerHTML = '<p class="settings-hint">Loading channels…</p>';

    Promise.all([
        fetch(apiUrl('/api/notify/services')).then(r => r.json()),
        fetch(apiUrl('/api/notify/prefs')).then(r => r.json()),
        fetch(apiUrl('/api/channels')).then(r => r.json())
    ])
        .then(([servicesData, prefs, channels]) => {
            const services = servicesData.services || [];
            const entities = servicesData.entities || [];

            if (servicesData.error) {
                select.innerHTML = `<option value="">${escapeHtml(servicesData.error)}</option>`;
            } else if (services.length === 0 && entities.length === 0) {
                select.innerHTML = '<option value="">No devices found — open the Home Assistant Companion App on your phone first</option>';
            } else {
                // Notify entities (Telegram bot chats, Discord channels and
                // others) are listed by name in their own group.
                select.innerHTML = '<option value="">Choose a device…</option>' +
                    (services.length ? '<optgroup label="Phones and notify services">' +
                        services.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('') +
                        '</optgroup>' : '') +
                    (entities.length ? '<optgroup label="Notification entities">' +
                        entities.map(e => `<option value="${escapeHtml(e.value)}">${escapeHtml(e.name)}</option>`).join('') +
                        '</optgroup>' : '');
                if (prefs.notify_service) select.value = prefs.notify_service;
            }
            // The saved device is gone from Home Assistant: a phone that was
            // removed, or an old Telegram notify service (removed in Home
            // Assistant 2026.11). Say so, instead of quietly showing
            // "Choose a device…" while notifications fail.
            const saved = prefs.notify_service || '';
            const savedValue = saved.startsWith('entity:') ? saved : saved.replace(/^notify\./, '');
            const known = services.includes(savedValue) || entities.some(e => e.value === savedValue);
            if (savedValue && !servicesData.error && !known) {
                const label = savedValue.replace(/^entity:/, '');
                select.insertAdjacentHTML('beforeend',
                    `<option value="${escapeHtml(savedValue)}">${escapeHtml(label)} (not found)</option>`);
                select.value = savedValue;
                if (missing) {
                    missing.textContent = `Home Assistant no longer has the device "${label}", so notifications aren't being sent. Choose another device and save.`;
                    missing.classList.remove('hidden');
                    select.addEventListener('change', () => missing.classList.add('hidden'), { once: true });
                }
            }

            const subscribed = new Set(prefs.channels || []);
            if (!channels || channels.length === 0) {
                channelList.innerHTML = '<p class="settings-hint">No channels yet.</p>';
                return;
            }
            channelList.innerHTML = channels.map(ch => `
                <label class="settings-toggle-label">
                    <input type="checkbox" class="notify-channel-checkbox" value="${escapeHtml(ch.slug)}" ${subscribed.has(ch.slug) ? 'checked' : ''}>
                    ${escapeHtml(ch.icon)} ${escapeHtml(ch.name)}
                </label>
            `).join('');
        })
        .catch(() => {
            select.innerHTML = '<option value="">Couldn\'t load devices — try again</option>';
            channelList.innerHTML = '<p class="settings-hint">Couldn\'t load channels — try again.</p>';
        });
}

function saveNotifyPrefs() {
    const select = document.getElementById('notifyServiceSelect');
    const status = document.getElementById('notifySaveStatus');
    const notify_service = select ? select.value : '';
    const channels = Array.from(document.querySelectorAll('.notify-channel-checkbox:checked')).map(cb => cb.value);

    if (channels.length > 0 && !notify_service) {
        alert('Choose a device before subscribing to any channels.');
        return;
    }

    fetch(apiUrl('/api/notify/prefs'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_service, channels })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            // Deliberately does NOT close the settings modal — the
            // device dropdown and channel list need to stay reachable so
            // changing your mind is just "tick a different box, Save
            // again", not "reopen Settings from scratch".
            if (status) {
                status.textContent = 'Saved';
                status.classList.remove('hidden');
            }
        })
        .catch(() => alert("Couldn't save notification settings. Please try again."));
}

function sendTestNotification() {
    const select = document.getElementById('notifyServiceSelect');
    const notify_service = select ? select.value : '';
    if (!notify_service) {
        alert('Choose a device first.');
        return;
    }

    fetch(apiUrl('/api/notify/test'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_service })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
            } else {
                alert('Test notification sent — check your phone.');
            }
        })
        .catch(() => alert("Couldn't send a test notification."));
}

function loadChannelsSettings() {
    const list = document.getElementById('settingsChannelList');
    if (!list) return;
    list.innerHTML = '<p class="settings-hint">Loading channels…</p>';

    const canManage = window.IS_ADMIN || window.IS_OWNER;

    Promise.all([
        fetch(apiUrl('/api/channels')).then(r => r.json()),
        fetch(apiUrl('/api/categories')).then(r => r.json()),
    ])
        .then(([channels, categories]) => {
            if (!channels || channels.length === 0) {
                list.innerHTML = '<p class="settings-hint">No channels yet.</p>';
                return;
            }
            // Same layout as the admin panel's Channels tab: one group per
            // category, and for the owner or an admin a ⠿ handle to drag a
            // channel within its category or into another one.
            list.innerHTML = categories.map(cat => {
                const rows = channels.filter(ch => ch.category_id === cat.id).map(ch => `
                    <div class="settings-channel-row channel-drag-row" data-slug="${escapeHtml(ch.slug)}">
                        ${canManage ? '<span class="drag-handle" title="Drag to reorder or move to another category">⠿</span>' : ''}
                        <span>${escapeHtml(ch.icon)}</span>
                        <span style="flex:1;">${escapeHtml(ch.name)}</span>
                        ${canManage ? `<button class="settings-channel-delete" onclick="deleteChannelSettings('${escapeHtml(ch.slug)}')" title="Delete channel"${channels.length <= 1 ? ' disabled' : ''}>✕</button>` : ''}
                    </div>
                `).join('');
                if (!rows && !canManage) return '';
                return `
                    <div class="channel-category-group">
                        <div class="channel-category-group-header">${escapeHtml(cat.name)}</div>
                        <div class="channel-category-group-list" data-category-id="${Number(cat.id)}">
                            ${rows || '<div class="channel-category-group-empty">Drag a channel here</div>'}
                        </div>
                    </div>
                `;
            }).join('');
            if (canManage) initChannelDragDrop(list, saveChannelOrderSettings);
        })
        .catch(() => {
            list.innerHTML = '<p class="settings-hint">Couldn\'t load channels.</p>';
        });

    loadChannelCategoriesForAddForm();
    loadCategoriesSettings();
}

function saveChannelOrderSettings(channelsByCategory) {
    const status = document.getElementById('settingsChannelReorderStatus');
    const show = (text, isError) => {
        if (!status) return;
        status.textContent = text;
        status.classList.toggle('channel-reorder-error', !!isError);
    };
    show('Saving…');
    fetch(apiUrl('/api/channels/reorder'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channels: channelsByCategory }),
    })
        .then(r => r.json().then(data => ({ ok: r.ok, data })))
        .then(({ ok, data }) => {
            if (!ok) throw new Error(data.error || 'Could not save the new order.');
            show('Saved.');
            setTimeout(() => { if (status && status.textContent === 'Saved.') show(''); }, 2000);
            rebuildChannelSidebar(data.channels);
        })
        .catch(err => {
            // The list now shows an order the server didn't save; reload
            // it to put back the real one.
            show(err.message || 'Could not save the new order.', true);
            loadChannelsSettings();
        });
}

// Categories themselves aren't creatable or deletable from here (that
// stays admin-panel-only, see admin_add_category/admin_delete_category
// on the server) — this is purely for reordering, which is owner/admin
// like channel management, not admin-only like creating one.
function loadCategoriesSettings() {
    const list = document.getElementById('settingsCategoryList');
    if (!list) return;
    list.innerHTML = '<p class="settings-hint">Loading categories…</p>';

    const canManage = window.IS_ADMIN || window.IS_OWNER;

    fetch(apiUrl('/api/categories'))
        .then(r => r.json())
        .then(categories => {
            if (!categories || categories.length === 0) {
                list.innerHTML = '<p class="settings-hint">No categories yet.</p>';
                return;
            }
            list.innerHTML = categories.map((cat, idx, arr) => `
                <div class="settings-channel-row">
                    <span style="flex:1;">${escapeHtml(cat.name)}</span>
                    ${canManage ? `
                        <button class="settings-reorder-btn" onclick="moveCategorySettings(${cat.id}, 'up')" title="Move up"${idx === 0 ? ' disabled' : ''}>▲</button>
                        <button class="settings-reorder-btn" onclick="moveCategorySettings(${cat.id}, 'down')" title="Move down"${idx === arr.length - 1 ? ' disabled' : ''}>▼</button>
                    ` : ''}
                </div>
            `).join('');
        })
        .catch(() => {
            list.innerHTML = '<p class="settings-hint">Couldn\'t load categories.</p>';
        });
}

function moveCategorySettings(categoryId, direction) {
    fetch(apiUrl('/api/categories/move'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category_id: categoryId, direction })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            // Also redraws the channel list, which is grouped in category order.
            loadChannelsSettings();
            rebuildChannelSidebar(data.channels);
        })
        .catch(() => alert("Couldn't move the category. Please try again."));
}

// Rebuilds the sidebar's channel-list section from scratch against a
// fresh, authoritative channel list — needed after a reorder, since
// the sidebar is otherwise only ever built once, server-side, at page
// load, with no client-side path for re-sorting what's already there
// (addChannelToSidebar only ever appends one new entry in place).
function rebuildChannelSidebar(channels) {
    const channelList = document.querySelector('.channel-sidebar .channel-list');
    if (!channelList) return;

    // Group into the same category-ordered structure the server-side
    // template produces, using each category's own first appearance in
    // this already category-ordered list to preserve category order
    // without needing a separate /api/categories round-trip here.
    const categoryOrder = [];
    const byCategoryId = {};
    channels.forEach(ch => {
        if (!byCategoryId[ch.category_id]) {
            byCategoryId[ch.category_id] = { name: ch.category_name, channels: [] };
            categoryOrder.push(ch.category_id);
        }
        byCategoryId[ch.category_id].channels.push(ch);
    });

    channelList.innerHTML = categoryOrder.map(catId => {
        const cat = byCategoryId[catId];
        const channelsHtml = cat.channels.map(ch => `
            <div class="channel${ch.slug === currentChannel ? ' active' : ''}" data-channel="${escapeHtml(ch.slug)}">
                <span class="channel-icon">${escapeHtml(ch.icon)}</span>
                <span class="channel-name">${escapeHtml(ch.name)}</span>
                <span class="mention-badge hidden" data-mention-badge="${escapeHtml(ch.slug)}"></span>
            </div>
        `).join('');
        return `<div class="category">${escapeHtml(cat.name)}</div><div class="category-channels" data-category-id="${catId}">${channelsHtml}</div>`;
    }).join('');

    // innerHTML replacement drops any previously-attached listeners —
    // re-wire clicks on the fresh elements, same handler switchChannel()
    // click binding uses everywhere else channels get created.
    channelList.querySelectorAll('.channel').forEach(el => {
        el.addEventListener('click', function() {
            switchChannel(this.dataset.channel);
        });
    });

    // Badge/unread state isn't part of what /api/channels returns, so
    // it has to be re-fetched and reapplied after the rebuild rather
    // than preserved through it.
    refreshChannelIndicators();
}

// Populates the category dropdown in the "Add a channel" form — a
// channel always needs a real, existing category to belong to, so this
// has to be current every time the form could be used, not just
// fetched once at page load.
function loadChannelCategoriesForAddForm() {
    const select = document.getElementById('newChannelCategory');
    if (!select) return;
    select.innerHTML = '<option value="">Loading categories…</option>';

    fetch(apiUrl('/api/categories'))
        .then(r => r.json())
        .then(categories => {
            if (!categories || categories.length === 0) {
                // Shouldn't actually happen — the server always keeps at
                // least one category — but a channel truly cannot be
                // added without one, so this is the honest state to show
                // if it somehow ever does.
                select.innerHTML = '<option value="">No categories yet — ask an admin to add one</option>';
                return;
            }
            select.innerHTML = '<option value="">Choose a category…</option>' +
                categories.map(cat => `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`).join('');
        })
        .catch(() => {
            select.innerHTML = '<option value="">Couldn\'t load categories — try again</option>';
        });
}

function deleteChannelSettings(slug) {
    if (!confirm(`Delete #${slug}? Its messages are hidden, not erased, and come back if a channel with the same name is added again.`)) return;

    fetch(apiUrl('/api/channels/delete'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            loadChannelsSettings();
            loadNotifySettings(); // it may have been someone's subscribed channel
            removeChannelFromSidebar(slug, data.channels || []);
        })
        .catch(() => alert("Couldn't delete the channel. Please try again."));
}

function removeChannelFromSidebar(slug, remainingChannels) {
    const el = document.querySelector(`.channel-sidebar .channel[data-channel="${CSS.escape(slug)}"]`);
    const wasActive = el && el.classList.contains('active');
    if (el) el.remove();

    // If the channel you were actively viewing is the one just deleted,
    // land somewhere that still exists instead of showing a channel
    // that's no longer in the sidebar.
    if (wasActive && remainingChannels.length > 0) {
        switchChannel(remainingChannels[0].slug);
    }
}

// Sidebar channel elements each get their own click listener at page
// load (see initializeChat()), not a delegated one — so a channel added
// without a full page reload needs the same treatment here to actually
// be clickable.
function addChannelToSidebar(ch) {
    // Channels are now grouped by category in the sidebar (see
    // index.html) — this has to land in the right category's own
    // container, not just get appended to a flat list the way it used
    // to. The category itself is guaranteed to already be there: a
    // channel can only ever be added into a category that already
    // exists, and the sidebar renders every category server-side at
    // page load.
    const categoryGroup = document.querySelector(`.category-channels[data-category-id="${ch.category_id}"]`);
    if (!categoryGroup) return;
    if (categoryGroup.querySelector(`.channel[data-channel="${CSS.escape(ch.slug)}"]`)) return;

    const el = document.createElement('div');
    el.className = 'channel';
    el.dataset.channel = ch.slug;
    el.innerHTML = `<span class="channel-icon">${escapeHtml(ch.icon)}</span><span class="channel-name">${escapeHtml(ch.name)}</span><span class="mention-badge hidden" data-mention-badge="${escapeHtml(ch.slug)}"></span>`;
    el.addEventListener('click', function() {
        switchChannel(this.dataset.channel);
    });
    categoryGroup.appendChild(el);
}

function addChannel() {
    const iconInput = document.getElementById('newChannelIcon');
    const nameInput = document.getElementById('newChannelName');
    const categorySelect = document.getElementById('newChannelCategory');
    const status = document.getElementById('addChannelStatus');
    const icon = iconInput ? iconInput.value.trim() : '';
    const name = nameInput ? nameInput.value.trim() : '';
    const category_id = categorySelect ? categorySelect.value : '';

    if (!name) {
        alert('Give the channel a name first.');
        return;
    }
    if (!category_id) {
        alert('Choose a category first.');
        return;
    }

    fetch(apiUrl('/api/channels/add'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, icon, category_id })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            if (nameInput) nameInput.value = '';
            if (iconInput) iconInput.value = '';
            if (status) {
                status.textContent = `Added #${name}`;
                status.classList.remove('hidden');
            }
            loadChannelsSettings();
            // The new channel should be immediately selectable in the
            // notification tab's per-channel list too.
            loadNotifySettings();
            const added = (data.channels || []).find(c => c.slug === data.slug);
            if (added) addChannelToSidebar(added);
        })
        .catch(() => alert("Couldn't add the channel. Please try again."));
}

function closeMySettings() {
    const modal = document.getElementById('settingsModal');
    if (modal) modal.classList.add('hidden');
}

function saveMyAlias() {
    const input = document.getElementById('myAliasInput');
    const alias = input ? input.value.trim() : '';

    fetch(apiUrl('/api/my-alias'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias })
    })
        .then(r => r.json())
        .then(() => {
            // Reload so the new name applies everywhere at once — the
            // sidebar, the header, and every past message you've sent.
            forceFreshReload();
        })
        .catch(() => {
            alert("Couldn't save your display name. Please try again.");
        });
}

// Birthdate, anniversary and phone in Settings → Profile. Shown to
// everyone on your profile card (see openProfileCard()).
const PROFILE_DETAIL_INPUTS = { birthdate: 'myBirthdate', anniversary: 'myAnniversary', phone: 'myPhone' };

function fillMyProfileDetails(details) {
    const today = localDateString(new Date());
    Object.entries(PROFILE_DETAIL_INPUTS).forEach(([field, id]) => {
        const input = document.getElementById(id);
        if (!input) return;
        input.value = details[field] || '';
        if (input.type === 'date') input.max = today;
    });
    const status = document.getElementById('myProfileDetailsStatus');
    if (status) status.classList.add('hidden');
}

function saveMyProfileDetails() {
    const body = {};
    Object.entries(PROFILE_DETAIL_INPUTS).forEach(([field, id]) => {
        const input = document.getElementById(id);
        body[field] = input ? input.value.trim() : '';
    });
    fetch(apiUrl('/api/my-profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
        .then(r => r.json().then(data => ({ ok: r.ok, data })))
        .then(({ ok, data }) => {
            if (!ok) throw new Error(data.error || "Couldn't save your details.");
            fillMyProfileDetails(data);
            const status = document.getElementById('myProfileDetailsStatus');
            if (status) {
                status.textContent = 'Saved.';
                status.classList.remove('hidden');
            }
        })
        .catch(err => alert(err.message || "Couldn't save your details. Please try again."));
}

// YYYY-MM-DD for a date in the viewer's own time zone (toISOString would
// use UTC, which is already tomorrow or still yesterday for part of the day).
function localDateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// ---- Profile card ----
// Clicking a name (or the avatar beside it) in the chat opens a small
// card over the chat with whatever that person has shared, and a
// "Where am I?" button when Home Assistant can locate them.
let profileCardRequest = 0;

function openProfileCard(userId, anchor) {
    const card = document.getElementById('profileCard');
    if (!card || !userId) return;
    const request = ++profileCardRequest;
    card.innerHTML = '<div class="profile-card-note">Loading…</div>';
    card.classList.remove('hidden');
    positionProfileCard(card, anchor);
    fetch(apiUrl(`/api/profile/${encodeURIComponent(userId)}`))
        .then(r => r.json().then(data => ({ ok: r.ok, data })))
        .then(({ ok, data }) => {
            if (request !== profileCardRequest) return;
            if (!ok) throw new Error(data.error);
            card.innerHTML = buildProfileCardHtml(data);
            positionProfileCard(card, anchor);
        })
        .catch(() => {
            if (request !== profileCardRequest) return;
            card.innerHTML = '<div class="profile-card-note">Couldn\'t load this profile.</div>';
        });
}

function closeProfileCard() {
    profileCardRequest++;
    const card = document.getElementById('profileCard');
    if (card) card.classList.add('hidden');
}

function buildProfileCardHtml(profile) {
    const rows = [];
    if (profile.birthdate) rows.push(['Birthday', escapeHtml(formatProfileDate(profile.birthdate))]);
    if (profile.anniversary) rows.push(['Anniversary', escapeHtml(formatProfileDate(profile.anniversary))]);
    if (profile.phone) {
        rows.push(['Phone', `<a href="${escapeHtml(phoneMatchToTelHref(profile.phone, null))}" class="phone-link">${escapeHtml(profile.phone)}</a>`]);
    }
    const detailsHtml = rows.length
        ? `<dl class="profile-card-details">${rows.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('')}</dl>`
        : `<div class="profile-card-note">${escapeHtml(profile.name)} hasn't shared any details yet.</div>`;
    const whereHtml = profile.person_entity
        ? `<button type="button" class="btn btn-primary profile-card-where" data-person-entity="${escapeHtml(profile.person_entity)}">Where am I?</button>`
        : '';
    return `
        <button type="button" class="profile-card-close" title="Close" aria-label="Close">×</button>
        <div class="profile-card-header">
            <div class="avatar profile-card-avatar">${avatarInnerHtml(profile.avatar_url, profile.name)}</div>
            <div class="profile-card-name">${escapeHtml(profile.name)}</div>
        </div>
        ${detailsHtml}
        ${whereHtml}
    `;
}

// "1985-03-04" -> "March 4, 1985", in the viewer's own language. Built
// from the parts so a time zone can't shift it to the day before.
function formatProfileDate(value) {
    const [year, month, day] = value.split('-').map(Number);
    if (!year || !month || !day) return value;
    return new Date(year, month - 1, day).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
}

// Next to the clicked name, kept inside the window; above it if there's
// no room below.
function positionProfileCard(card, anchor) {
    const margin = 8;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const rect = anchor ? anchor.getBoundingClientRect() : { left: margin, bottom: margin, top: margin };
    let left = Math.min(rect.left, window.innerWidth - width - margin);
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - margin) top = rect.top - height - 6;
    card.style.left = Math.max(margin, left) + 'px';
    card.style.top = Math.max(margin, top) + 'px';
}

// Opens Home Assistant's location window for this person on top of the
// page Home Assistant is showing right now, i.e. over the chat. Home
// Assistant opens it for ?more-info-entity-id= on any page, and changing
// only the query string doesn't reload the app. The app is served from
// the same origin as Home Assistant, so the top window's path is readable.
function openPersonLocation(personEntity) {
    const query = `?more-info-entity-id=${encodeURIComponent(personEntity)}`;
    let page = null;
    try {
        if (window.top !== window) page = window.top.location.pathname;
    } catch (e) {}
    if (!page) {
        // Not inside Home Assistant (opened directly): its map in a new tab.
        window.open(`/map${query}`, '_blank', 'noopener');
        return;
    }
    if (inHomeAssistantAppPanel) {
        // Home Assistant 2026.2+: no reload at all.
        window.parent.postMessage({ type: 'home-assistant/navigate', path: page + query }, window.location.origin);
    } else {
        // Older versions reload the page, chat included, with the window open.
        window.top.location.assign(page + query);
    }
}

document.addEventListener('click', (e) => {
    const card = document.getElementById('profileCard');
    if (!card) return;

    const where = e.target.closest('.profile-card-where');
    if (where) {
        closeProfileCard();
        openPersonLocation(where.dataset.personEntity);
        return;
    }
    if (e.target.closest('.profile-card-close')) {
        closeProfileCard();
        return;
    }
    if (card.contains(e.target)) return;

    // The avatar of a grouped follow-up message is hidden, so only a
    // message showing its header opens a card from the avatar.
    const trigger = e.target.closest('.message-author, .message:not(.message-grouped) > .message-avatar');
    const message = trigger && trigger.closest('.message');
    const userId = message && message.dataset.senderId;
    if (userId && userId !== 'ha-bot') {
        openProfileCard(userId, trigger);
        return;
    }
    if (!card.classList.contains('hidden')) closeProfileCard();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeProfileCard();
});

// Current avatar as last loaded from /api/me — lets removeMyAvatar() know
// whether there's actually anything to remove without a round-trip.
let myCurrentAvatarUrl = '';

function setAvatarPreview(avatarUrl) {
    myCurrentAvatarUrl = avatarUrl || '';
    const preview = document.getElementById('myAvatarPreview');
    const removeBtn = document.getElementById('removeAvatarBtn');
    if (preview) preview.innerHTML = avatarInnerHtml(myCurrentAvatarUrl, currentUser);
    if (removeBtn) removeBtn.classList.toggle('hidden', !myCurrentAvatarUrl);
}

function uploadMyAvatar(event) {
    const fileInput = event.target;
    const file = fileInput.files[0];
    if (!file) return;

    // GIFs skip the cropper entirely and upload as-is — cropping means
    // rendering to a canvas, which only ever captures a single static
    // frame and would silently strip the animation from an animated
    // avatar. Everything else (PNG/JPEG/WEBP) goes through cropping.
    if (file.type === 'image/gif') {
        submitAvatarFile(file, fileInput);
        return;
    }

    openAvatarCropper(file, fileInput);
}

function submitAvatarFile(file, fileInputToReset) {
    const formData = new FormData();
    // A real File (the GIF-bypass path) already carries its own
    // filename; a bare Blob (canvas.toBlob()'s output, from the crop
    // flow) doesn't, and would otherwise default to the generic name
    // "blob" — giving it a real one is purely for clarity/debugging,
    // not correctness, since the server derives the saved extension
    // from the declared mimetype either way, never the filename.
    formData.append('file', file, file.name || 'avatar-cropped.png');

    fetch(apiUrl('/api/my-avatar'), {
        method: 'POST',
        body: formData
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            // Reload so the new photo applies everywhere at once — the
            // sidebar, the header, and every past message you've sent —
            // same reasoning as saveMyAlias() above.
            forceFreshReload();
        })
        .catch(() => alert("Couldn't upload your avatar. Please try again."))
        .finally(() => { if (fileInputToReset) fileInputToReset.value = ''; });
}

// --- Avatar cropper ---
// A fixed-size circular viewport (see .avatar-crop-viewport in CSS) onto
// an image the person can drag to reposition and zoom to scale, always
// kept large enough to fully cover the viewport (no gaps). All position
// state below is in "already scaled" CSS pixels — offsetX/offsetY are
// where the image's top-left corner sits relative to the viewport's,
// not raw image coordinates.
let avatarCropState = null; // null when the modal isn't open
let avatarCropDrag = null; // null when not actively dragging
const AVATAR_CROP_VIEWPORT_SIZE = 280;
const AVATAR_CROP_MAX_ZOOM_MULTIPLIER = 3;
const AVATAR_CROP_OUTPUT_SIZE = 400;

function openAvatarCropper(file, fileInputToReset) {
    const modal = document.getElementById('avatarCropModal');
    const img = document.getElementById('avatarCropImage');
    if (!modal || !img) return;

    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;
    img.onerror = () => {
        // Without this, a corrupted file or a format quirk that passes
        // the file input's accept filter but isn't actually decodable
        // fails completely silently — the modal never opens, nothing
        // tells the person anything went wrong, and the object URL
        // leaks since nothing ever revokes it.
        URL.revokeObjectURL(objectUrl);
        img.onload = null;
        img.onerror = null;
        if (fileInputToReset) fileInputToReset.value = '';
        alert("Couldn't open that image. Please try a different photo.");
    };
    img.onload = () => {
        img.onerror = null;
        const minScale = AVATAR_CROP_VIEWPORT_SIZE / Math.min(img.naturalWidth, img.naturalHeight);
        avatarCropState = {
            file,
            fileInputToReset,
            objectUrl,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            minScale,
            scale: minScale,
            // Centered by default — the dimension that overflows the
            // viewport (whichever one isn't the constraining one that
            // minScale was based on) starts evenly split on both sides.
            offsetX: (AVATAR_CROP_VIEWPORT_SIZE - img.naturalWidth * minScale) / 2,
            offsetY: (AVATAR_CROP_VIEWPORT_SIZE - img.naturalHeight * minScale) / 2,
        };
        const zoomSlider = document.getElementById('avatarCropZoom');
        if (zoomSlider) zoomSlider.value = 0;
        renderAvatarCropTransform();
        modal.classList.remove('hidden');
    };
}

function clampAvatarCropOffsets(state) {
    const displayedWidth = state.naturalWidth * state.scale;
    const displayedHeight = state.naturalHeight * state.scale;
    // Image edges can never pull inward past the viewport edges — right
    // edge must reach at least the viewport's right side, left edge can
    // never be right of the viewport's left side, and so on for top/bottom.
    state.offsetX = Math.min(0, Math.max(AVATAR_CROP_VIEWPORT_SIZE - displayedWidth, state.offsetX));
    state.offsetY = Math.min(0, Math.max(AVATAR_CROP_VIEWPORT_SIZE - displayedHeight, state.offsetY));
}

function renderAvatarCropTransform() {
    if (!avatarCropState) return;
    const img = document.getElementById('avatarCropImage');
    if (!img) return;
    clampAvatarCropOffsets(avatarCropState);
    img.style.width = `${avatarCropState.naturalWidth * avatarCropState.scale}px`;
    img.style.height = `${avatarCropState.naturalHeight * avatarCropState.scale}px`;
    img.style.transform = `translate(${avatarCropState.offsetX}px, ${avatarCropState.offsetY}px)`;
}

function onAvatarCropZoomChange() {
    if (!avatarCropState) return;
    const slider = document.getElementById('avatarCropZoom');
    if (!slider) return;
    const t = Number(slider.value) / 100; // 0..1
    avatarCropState.scale = avatarCropState.minScale * (1 + t * (AVATAR_CROP_MAX_ZOOM_MULTIPLIER - 1));
    // Re-clamping (inside renderAvatarCropTransform) rather than
    // re-centering keeps whatever part of the photo was framed before
    // the zoom change as close to framed as it can still validly be,
    // instead of snapping back to center on every slider move.
    renderAvatarCropTransform();
}

function avatarCropPointerPos(e) {
    if (e.touches && e.touches.length > 0) {
        return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
    return { x: e.clientX, y: e.clientY };
}

function onAvatarCropDragStart(e) {
    if (!avatarCropState) return;
    const pos = avatarCropPointerPos(e);
    avatarCropDrag = {
        startX: pos.x,
        startY: pos.y,
        startOffsetX: avatarCropState.offsetX,
        startOffsetY: avatarCropState.offsetY,
    };
    const viewport = document.getElementById('avatarCropViewport');
    if (viewport) viewport.classList.add('dragging');
    e.preventDefault();
}

function onAvatarCropDragMove(e) {
    if (!avatarCropDrag || !avatarCropState) return;
    const pos = avatarCropPointerPos(e);
    avatarCropState.offsetX = avatarCropDrag.startOffsetX + (pos.x - avatarCropDrag.startX);
    avatarCropState.offsetY = avatarCropDrag.startOffsetY + (pos.y - avatarCropDrag.startY);
    renderAvatarCropTransform();
    e.preventDefault();
}

function onAvatarCropDragEnd() {
    avatarCropDrag = null;
    const viewport = document.getElementById('avatarCropViewport');
    if (viewport) viewport.classList.remove('dragging');
}

function applyAvatarCrop() {
    if (!avatarCropState) return;
    const img = document.getElementById('avatarCropImage');
    if (!img) return;

    // Working backward from the current on-screen transform to figure
    // out which square region of the *original, full-resolution* image
    // is currently visible in the viewport — dividing by scale converts
    // from on-screen (already-scaled) pixels back to natural image
    // pixels.
    const sourceX = -avatarCropState.offsetX / avatarCropState.scale;
    const sourceY = -avatarCropState.offsetY / avatarCropState.scale;
    const sourceSize = AVATAR_CROP_VIEWPORT_SIZE / avatarCropState.scale;

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_CROP_OUTPUT_SIZE;
    canvas.height = AVATAR_CROP_OUTPUT_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, sourceX, sourceY, sourceSize, sourceSize, 0, 0, AVATAR_CROP_OUTPUT_SIZE, AVATAR_CROP_OUTPUT_SIZE);

    const fileInputToReset = avatarCropState.fileInputToReset;
    canvas.toBlob(blob => {
        if (!blob) {
            alert("Couldn't process that image. Please try a different photo.");
            return;
        }
        closeAvatarCropper();
        submitAvatarFile(blob, fileInputToReset);
    }, 'image/png');
}

function closeAvatarCropper() {
    const modal = document.getElementById('avatarCropModal');
    if (modal) modal.classList.add('hidden');
    if (avatarCropState) {
        // Selecting Cancel (rather than Save) still leaves a picked file
        // sitting in the <input> — without resetting it here, choosing
        // the exact same file again afterward wouldn't even fire a
        // change event (browsers only fire "change" when the value
        // actually differs from before), so the cropper would silently
        // fail to reopen.
        if (avatarCropState.fileInputToReset) avatarCropState.fileInputToReset.value = '';
        URL.revokeObjectURL(avatarCropState.objectUrl);
    }
    avatarCropState = null;
    avatarCropDrag = null;
}

function removeMyAvatar() {
    if (!myCurrentAvatarUrl) return;

    fetch(apiUrl('/api/my-avatar'), { method: 'DELETE' })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                alert(data.error);
                return;
            }
            forceFreshReload();
        })
        .catch(() => alert("Couldn't remove your avatar. Please try again."));
}

function loadCustomEmojiList() {
    const list = document.getElementById('customEmojiList');
    if (!list) return;
    list.innerHTML = '';
    
    Object.entries(customEmojis).forEach(([name, url]) => {
        const item = document.createElement('div');
        item.className = 'custom-emoji-item';
        item.innerHTML = `
            <img src="${safeUrl(resolveUrl(url))}" alt="${escapeHtml(name)}">
            <span>${escapeHtml(name)}</span>
        `;
        list.appendChild(item);
    });
}

function uploadEmoji() {
    const nameInput = document.getElementById('newEmojiName');
    const fileInput = document.getElementById('emojiFileInput');
    
    if (!nameInput || !fileInput) return;
    
    const name = nameInput.value.trim();
    if (!name || !fileInput.files[0]) {
        alert('Please provide a name and image');
        return;
    }
    
    const formData = new FormData();
    formData.append('name', name.replace(/:/g, ''));
    formData.append('file', fileInput.files[0]);
    formData.append('created_by', currentUser || 'unknown');
    
    fetch(apiUrl('/api/emoji/upload'), {
        method: 'POST',
        body: formData
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            customEmojis[data.name] = data.url;
            loadCustomEmojiList();
            nameInput.value = '';
            fileInput.value = '';
        } else {
            alert(data.error);
        }
    });
}

function openReactionPicker(messageId, btnEl) {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    const gifPicker = document.getElementById('gifPicker');
    if (gifPicker) gifPicker.classList.add('hidden');

    // Clicking the same message's reaction button again closes the
    // picker, same toggle behavior as the composer's emoji button.
    const alreadyOpenForThis = !picker.classList.contains('hidden') &&
        emojiPickerContext && emojiPickerContext.messageId === messageId;
    if (alreadyOpenForThis) {
        hideEmojiPicker();
        return;
    }

    emojiPickerContext = { messageId };
    picker.classList.remove('hidden');

    // Anchor it near the button that was clicked instead of the
    // composer's fixed bottom-right spot, clamped to the viewport so it
    // doesn't get cut off for messages near the top or edges of the
    // screen.
    picker.style.position = 'fixed';
    const rect = btnEl.getBoundingClientRect();
    const margin = 8;
    const width = picker.offsetWidth || 380;
    const height = picker.offsetHeight || 420;

    let left = rect.right - width;
    if (left < margin) left = margin;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;

    let top = rect.bottom + margin;
    if (top + height > window.innerHeight - margin) top = rect.top - height - margin;
    if (top < margin) top = margin;

    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;
    picker.style.right = 'auto';
    picker.style.bottom = 'auto';

    clearEmojiSearchInput();
    switchEmojiTabProgrammatic('recent');
}

// switchEmojiTab() reads `event.target`, which only exists for a real
// click — calling it programmatically (no click event) would throw.
// This does the same tab-switch without relying on a click event.
function switchEmojiTabProgrammatic(category) {
    document.querySelectorAll('.emoji-tab').forEach(t => t.classList.remove('active'));
    const tab = document.querySelector(`.emoji-tab[onclick="switchEmojiTab('${category}')"]`);
    if (tab) tab.classList.add('active');
    currentEmojiCategory = category;
    loadEmojiCategory(category);
}

function toggleReaction(messageId, emoji) {
    socket.emit('add_reaction', {
        message_id: messageId,
        emoji: emoji,
        user: currentUser
    });
}

function deleteMessage(messageId) {
    if (!confirm('Delete this message? This can\'t be undone.')) return;
    socket.emit('delete_message', { message_id: messageId });
}

function openMoveChannelPicker(messageId, btnEl) {
    const picker = document.getElementById('moveChannelPicker');
    if (!picker) return;

    // Clicking the same message's move button again closes it, same
    // toggle behavior as the reaction picker.
    const alreadyOpenForThis = !picker.classList.contains('hidden') &&
        moveChannelPickerContext && moveChannelPickerContext.messageId === messageId;
    if (alreadyOpenForThis) {
        hideMoveChannelPicker();
        return;
    }

    // Built fresh from the sidebar every time this opens, rather than
    // kept as a second, separately-maintained list — the sidebar is
    // already the authoritative, currently-rendered set of real
    // channels, so reading it directly can't drift out of sync with it.
    const channelEls = Array.from(document.querySelectorAll('.channel-sidebar .channel'));
    const options = channelEls
        .map(el => ({
            slug: el.dataset.channel,
            name: el.querySelector('.channel-name')?.textContent || el.dataset.channel,
        }))
        // Every message currently on screen belongs to whatever channel
        // is open right now — there's no separate per-message channel
        // to read — so excluding currentChannel here is exactly
        // excluding the message's own channel.
        .filter(ch => ch.slug && ch.slug !== currentChannel);

    if (options.length === 0) return;

    // A channel slug is server-validated down to [a-z0-9-] (see
    // slugify() server-side) — unlike a custom emoji name or username
    // elsewhere in this file, it can never contain a quote that would
    // break out of this onclick string, so interpolating it directly
    // here is safe.
    picker.innerHTML = options.map(ch => `
        <div class="move-channel-option" onclick="moveMessageTo(${messageId}, '${ch.slug}')">
            ${escapeHtml(ch.name)}
        </div>
    `).join('');

    moveChannelPickerContext = { messageId };
    picker.classList.remove('hidden');

    // Anchored near the button that was clicked, clamped to the
    // viewport — identical positioning logic to openReactionPicker().
    picker.style.position = 'fixed';
    const rect = btnEl.getBoundingClientRect();
    const margin = 8;
    const width = picker.offsetWidth || 220;
    const height = picker.offsetHeight || 240;

    let left = rect.right - width;
    if (left < margin) left = margin;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;

    let top = rect.bottom + margin;
    if (top + height > window.innerHeight - margin) top = rect.top - height - margin;
    if (top < margin) top = margin;

    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;
}

function hideMoveChannelPicker() {
    const picker = document.getElementById('moveChannelPicker');
    if (!picker) return;
    picker.classList.add('hidden');
    moveChannelPickerContext = null;
}

function moveMessageTo(messageId, channel) {
    socket.emit('move_message', { message_id: messageId, channel: channel });
    hideMoveChannelPicker();
}

function pinMessage(messageId) {
    socket.emit('pin_message', { message_id: messageId });
}

function unpinMessage(messageId) {
    socket.emit('unpin_message', { message_id: messageId });
}

// Applied on both the 'message_pinned'/'message_unpinned' socket events
// (below) and locally in loadPinnedMessages() — everywhere the pinned
// state of a message already rendered in the channel needs to reflect a
// change without re-rendering the whole message from scratch.
function setMessagePinnedState(messageId, pinned) {
    const el = document.querySelector(`.message[data-id="${messageId}"]`);
    if (el) {
        el.classList.toggle('message-pinned', pinned);
        const label = el.querySelector('.message-pinned-label');
        if (pinned && !label) {
            const header = el.querySelector('.message-header');
            if (header) header.insertAdjacentHTML('beforeend', '<span class="message-pinned-label">📌 Pinned</span>');
        } else if (!pinned && label) {
            label.remove();
        }
        const btn = el.querySelector('.action-pin-btn');
        if (btn) {
            btn.classList.toggle('action-btn-active', pinned);
            btn.title = pinned ? 'Unpin message' : 'Pin message';
            btn.setAttribute('onclick', `${pinned ? 'unpinMessage' : 'pinMessage'}(${messageId})`);
        }
    }

    // Keeps the Pinned Messages panel live if it's currently open —
    // otherwise a pin/unpin from elsewhere (another device, another
    // family member) wouldn't show up in it until the next time
    // someone closes and reopens the panel.
    const modal = document.getElementById('pinnedModal');
    if (modal && !modal.classList.contains('hidden')) {
        loadPinnedMessages();
    }
}

function removeMessageFromDom(messageId) {
    const el = document.querySelector(`.message[data-id="${messageId}"]`);
    if (el) el.remove();
    delete messageReactions[messageId];
}

function updateReaction(messageId, emoji, user, added) {
    if (!messageReactions[messageId]) messageReactions[messageId] = {};
    const bucket = messageReactions[messageId];

    if (added) {
        if (!bucket[emoji]) bucket[emoji] = [];
        if (!bucket[emoji].includes(user)) bucket[emoji].push(user);
    } else if (bucket[emoji]) {
        bucket[emoji] = bucket[emoji].filter(u => u !== user);
        if (bucket[emoji].length === 0) delete bucket[emoji];
    }

    renderMessageReactions(messageId);
}

// Full-size image viewer with its own zoom: pinch, double-tap/double-
// click, drag to pan when zoomed, and the mouse wheel. It can't rely on
// the browser's page zoom: the Home Assistant app turns pinch-zoom off
// by default, and the viewer is a fixed overlay, so zooming the page
// wouldn't zoom the image anyway. Everything is a CSS transform on the
// image (translate, then scale about its center), kept in viewerZoom.
const VIEWER_MAX_SCALE = 5;
const VIEWER_DOUBLE_TAP_SCALE = 2.5;
const VIEWER_TAP_SLOP = 10;       // px a tap may wander and still be a tap
const VIEWER_DOUBLE_TAP_MS = 300;

const viewerZoom = {
    scale: 1, x: 0, y: 0,
    pointers: new Map(),   // pointerId -> {x, y} for fingers/mouse down
    gesture: null,         // what the current pointers started as
    moved: false,          // the current gesture went beyond a tap
    suppressClick: false,  // swallow the click that ends a pan/pinch
    lastTap: null,         // {time, x, y} of the last tap on the image
    lastDownOnImage: false,
};

function viewerEls() {
    return {
        viewer: document.getElementById('imageViewer'),
        img: document.getElementById('viewerImage'),
    };
}

// The image's untransformed center on screen. Its layout box doesn't
// move when transformed, and scaling about the center doesn't move the
// center, so the transformed rect's center minus the translation is it.
function viewerImageCenter(img) {
    const r = img.getBoundingClientRect();
    return { x: r.left + r.width / 2 - viewerZoom.x, y: r.top + r.height / 2 - viewerZoom.y };
}

// Keeps a zoomed image covering the screen where it's bigger than the
// screen, and centered where it's smaller, so it can't be lost off-edge.
function clampViewerPan(img) {
    const z = viewerZoom;
    const maxX = Math.max(0, (img.offsetWidth * z.scale - window.innerWidth) / 2);
    const maxY = Math.max(0, (img.offsetHeight * z.scale - window.innerHeight) / 2);
    z.x = Math.min(maxX, Math.max(-maxX, z.x));
    z.y = Math.min(maxY, Math.max(-maxY, z.y));
}

function applyViewerTransform(animate) {
    const { viewer, img } = viewerEls();
    if (!viewer || !img) return;
    const z = viewerZoom;
    if (z.scale <= 1.01) { z.scale = 1; z.x = 0; z.y = 0; }
    clampViewerPan(img);
    img.classList.toggle('viewer-animate', !!animate);
    img.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.scale})`;
    viewer.classList.toggle('zoomed', z.scale > 1);
}

// Zooms to newScale keeping the screen point (fx, fy) over the same
// spot of the image — the point under the fingers, cursor or tap.
function zoomViewerAt(newScale, fx, fy, animate) {
    const { img } = viewerEls();
    if (!img) return;
    const z = viewerZoom;
    const s = Math.min(VIEWER_MAX_SCALE, Math.max(1, newScale));
    const c = viewerImageCenter(img);
    const ratio = s / z.scale;
    z.x = (fx - c.x) - (fx - c.x - z.x) * ratio;
    z.y = (fy - c.y) - (fy - c.y - z.y) * ratio;
    z.scale = s;
    applyViewerTransform(animate);
}

function resetViewerZoom() {
    Object.assign(viewerZoom, { scale: 1, x: 0, y: 0, gesture: null, moved: false, lastTap: null });
    viewerZoom.pointers.clear();
    applyViewerTransform(false);
}

function openImageViewer(url) {
    const { viewer, img } = viewerEls();
    if (viewer && img) {
        img.src = url;
        resetViewerZoom();
        viewer.classList.remove('hidden');
    }
}

function closeImageViewer() {
    const { viewer } = viewerEls();
    if (viewer) viewer.classList.add('hidden');
    resetViewerZoom();
}

function viewerPointerSnapshot() {
    const pts = [...viewerZoom.pointers.values()];
    if (pts.length >= 2) {
        const [a, b] = pts;
        return {
            mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        };
    }
    // A copy: the gesture keeps this as its starting point, and the
    // pointer's own entry keeps changing as it moves.
    return { mid: { x: pts[0].x, y: pts[0].y }, dist: 0 };
}

// (Re)starts the gesture from wherever the pointers are now — called
// whenever a finger is added or lifted, so going from two fingers back
// to one carries on as a pan instead of jumping.
function startViewerGesture() {
    const z = viewerZoom;
    if (z.pointers.size === 0) { z.gesture = null; return; }
    const snap = viewerPointerSnapshot();
    z.gesture = {
        pinch: z.pointers.size >= 2,
        startMid: snap.mid, startDist: snap.dist,
        startScale: z.scale, startX: z.x, startY: z.y,
    };
}

(function setUpImageViewerZoom() {
    const { viewer, img } = viewerEls();
    if (!viewer || !img) return;
    const z = viewerZoom;

    viewer.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.viewer-close')) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (z.pointers.size === 0) { z.moved = false; z.suppressClick = false; }
        // Whether it went down on the image is noted now: once the viewer
        // captures the pointer, pointerup's target is the viewer itself.
        z.pointers.set(e.pointerId, {
            x: e.clientX, y: e.clientY, downX: e.clientX, downY: e.clientY,
            onImage: e.target === img,
        });
        try { viewer.setPointerCapture(e.pointerId); } catch (_) { /* not supported */ }
        z.lastDownOnImage = e.target === img;
        if (z.pointers.size >= 2) z.moved = true;  // two fingers is never a tap
        startViewerGesture();
        e.preventDefault();
    });

    viewer.addEventListener('pointermove', (e) => {
        const p = z.pointers.get(e.pointerId);
        if (!p || !z.gesture) return;
        p.x = e.clientX; p.y = e.clientY;
        if (Math.hypot(p.x - p.downX, p.y - p.downY) > VIEWER_TAP_SLOP) z.moved = true;
        const g = z.gesture;
        const snap = viewerPointerSnapshot();
        if (g.pinch && z.pointers.size >= 2) {
            const s = Math.min(VIEWER_MAX_SCALE, Math.max(1, g.startScale * snap.dist / g.startDist));
            // Keep the image point that started under the fingers' midpoint
            // under their midpoint now: zooms and pans in one motion.
            const c = viewerImageCenter(img);
            z.x = (snap.mid.x - c.x) - (g.startMid.x - c.x - g.startX) * (s / g.startScale);
            z.y = (snap.mid.y - c.y) - (g.startMid.y - c.y - g.startY) * (s / g.startScale);
            z.scale = s;
            applyViewerTransform(false);
        } else if (z.scale > 1 && z.moved) {
            viewer.classList.add('panning');
            z.x = g.startX + (snap.mid.x - g.startMid.x);
            z.y = g.startY + (snap.mid.y - g.startMid.y);
            applyViewerTransform(false);
        }
    });

    function endPointer(e) {
        const p = z.pointers.get(e.pointerId);
        if (!p) return;
        z.pointers.delete(e.pointerId);
        viewer.classList.remove('panning');
        if (z.moved) z.suppressClick = true;

        // A tap (one pointer, didn't wander) on the image: two in quick
        // succession toggle zoom. Taps on the dark backdrop close the
        // viewer through the click handler below, as before.
        if (e.type === 'pointerup' && !z.moved && z.pointers.size === 0 && p.onImage) {
            const now = Date.now();
            const last = z.lastTap;
            if (last && now - last.time < VIEWER_DOUBLE_TAP_MS &&
                Math.hypot(e.clientX - last.x, e.clientY - last.y) < VIEWER_TAP_SLOP * 3) {
                z.lastTap = null;
                if (z.scale > 1) {
                    z.scale = 1;
                    applyViewerTransform(true);
                } else {
                    zoomViewerAt(VIEWER_DOUBLE_TAP_SCALE, e.clientX, e.clientY, true);
                }
            } else {
                z.lastTap = { time: now, x: e.clientX, y: e.clientY };
            }
        }
        startViewerGesture();
    }
    viewer.addEventListener('pointerup', endPointer);
    viewer.addEventListener('pointercancel', endPointer);

    viewer.addEventListener('click', (e) => {
        if (e.target.closest('.viewer-close')) { closeImageViewer(); return; }
        if (z.suppressClick) { z.suppressClick = false; return; }
        // Only the backdrop closes it; taps on the image are for zooming.
        // Checked against where the press started, since pointer capture
        // can make the click's target the viewer even for a tap on the image.
        if (e.target === viewer && !z.lastDownOnImage) closeImageViewer();
    });

    viewer.addEventListener('wheel', (e) => {
        e.preventDefault();
        // Trackpad pinches arrive as ctrl+wheel with small deltas, so
        // they get a stronger factor than a mouse wheel's big notches.
        const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
        zoomViewerAt(z.scale * factor, e.clientX, e.clientY, false);
    }, { passive: false });

    // iOS Safari's own pinch gesture events would otherwise zoom the
    // page underneath on older versions that ignore touch-action.
    viewer.addEventListener('gesturestart', (e) => e.preventDefault());

    // A different-sized image after a rotation could leave the pan out
    // of bounds, so re-clamp.
    window.addEventListener('resize', () => {
        if (!viewer.classList.contains('hidden')) applyViewerTransform(false);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !viewer.classList.contains('hidden')) closeImageViewer();
    });
})();

function addToSharedMedia(url) {
    const grid = document.getElementById('sharedMedia');
    if (!grid) return;
    
    const safe = safeUrl(url);
    const item = document.createElement('div');
    item.className = 'media-item';
    item.dataset.imageUrl = safe;
    item.innerHTML = `<img src="${safe}" loading="lazy">`;
    grid.insertBefore(item, grid.firstChild);
}

// Close emoji picker when clicking outside it (and not on one of its
// own trigger buttons — the composer's emoji button, or any message's
// reaction button, both of which open/reposition it themselves).
document.addEventListener('click', (e) => {
    const picker = document.getElementById('emojiPicker');
    if (!picker || picker.classList.contains('hidden')) return;
    const isTrigger = e.target.closest('.emoji-btn, .action-btn');
    if (!picker.contains(e.target) && !isTrigger) {
        hideEmojiPicker();
    }
});

// Same closing behavior for the "move to channel" picker, and for the
// same reason — a click on its own trigger button (any message's move
// button) opens/repositions it itself, so that's excluded here too.
document.addEventListener('click', (e) => {
    const picker = document.getElementById('moveChannelPicker');
    if (!picker || picker.classList.contains('hidden')) return;
    const isTrigger = e.target.closest('.action-btn');
    if (!picker.contains(e.target) && !isTrigger) {
        hideMoveChannelPicker();
    }
});

// A reaction picker is anchored to the message it was opened from at a
// single point in time — it doesn't track scroll position. Scrolling the
// message list would leave it floating next to the wrong message, so
// just close it instead. The move-channel picker is anchored the same
// way, for the same reason.
document.addEventListener('DOMContentLoaded', () => {
    const messagesContainer = document.getElementById('messagesContainer');
    if (!messagesContainer) return;
    messagesContainer.addEventListener('scroll', () => {
        if (emojiPickerContext) hideEmojiPicker();
        if (moveChannelPickerContext) hideMoveChannelPicker();
        updateScrollToBottomButton();
        // 150px rather than exactly 0 — triggering the fetch a little
        // before the person actually hits the very top means the next
        // page is usually already loaded (or loading) by the time they
        // get there, rather than them hitting a dead stop and having to
        // wait.
        if (messagesContainer.scrollTop < 150) {
            loadOlderMessages();
        }
        // After a jump: near the end of the loaded window, load newer.
        if (historyLoadState.hasNewer &&
            messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight < 150) {
            loadNewerMessages();
        }
    });
});

// --- Jump to bottom ---
// Also changes what happens when a new message arrives (see the
// new_message handler): previously every incoming message force-scrolled
// everyone to the bottom, which yanked the view out from under anyone who
// had scrolled up to read earlier messages. Now that only happens if you
// were already at the bottom — otherwise the message still arrives, but
// you stay where you are and this button lights up instead.
let unseenMessageCount = 0;
const SCROLL_BOTTOM_THRESHOLD = 80; // px of slack still counted as "at the bottom"

function isNearBottom(container) {
    // While looking at older messages after a jump, the end of what's
    // loaded isn't the end of the chat. Treating it as "not at the bottom"
    // keeps every stick-to-bottom path (reactions, previews, images) from
    // pulling the view down, and keeps the scroll-to-bottom button shown.
    if (historyLoadState.hasNewer) return false;
    if (!container) return true;
    return container.scrollHeight - container.scrollTop - container.clientHeight <= SCROLL_BOTTOM_THRESHOLD;
}

function updateScrollToBottomButton() {
    const container = document.getElementById('messagesContainer');
    const btn = document.getElementById('scrollToBottomBtn');
    if (!container || !btn) return;

    if (isNearBottom(container)) {
        btn.classList.add('hidden');
        unseenMessageCount = 0;
        updateScrollToBottomBadge();
    } else {
        btn.classList.remove('hidden');
    }
}

function updateScrollToBottomBadge() {
    const badge = document.getElementById('scrollToBottomBadge');
    if (!badge) return;
    if (unseenMessageCount > 0) {
        badge.textContent = unseenMessageCount > 99 ? '99+' : String(unseenMessageCount);
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

function jumpToBottom() {
    // Looking at older messages after a jump: load the newest page,
    // which lands at the bottom (and resets the count below).
    if (historyLoadState.hasNewer) {
        switchChannel(currentChannel);
        return;
    }
    scrollToBottom();
    unseenMessageCount = 0;
    updateScrollToBottomBadge();
    const btn = document.getElementById('scrollToBottomBtn');
    if (btn) btn.classList.add('hidden');
}

// --- GIF picker (GIPHY) ---
// The picker loads trending GIFs on first open, then re-queries as the
// person types (debounced). A monotonically increasing request id guards
// against an older, slower response overwriting a newer one if replies
// arrive out of order.
let gifSearchTimeout = null;
let gifRequestSeq = 0;

function toggleGifPicker() {
    const picker = document.getElementById('gifPicker');
    if (!picker) return;

    const emojiPicker = document.getElementById('emojiPicker');
    if (emojiPicker) emojiPicker.classList.add('hidden');

    const opening = picker.classList.contains('hidden');
    picker.classList.toggle('hidden');
    if (!opening) return;

    const input = document.getElementById('gifSearchInput');
    if (input && !input.dataset.bound) {
        input.dataset.bound = '1';
        input.addEventListener('input', onGifSearchInput);
        input.focus();
    }
    if (!picker.dataset.loaded) {
        picker.dataset.loaded = '1';
        fetchGifs('');
    }
}

function onGifSearchInput() {
    const input = document.getElementById('gifSearchInput');
    if (!input) return;
    clearTimeout(gifSearchTimeout);
    gifSearchTimeout = setTimeout(() => fetchGifs(input.value.trim()), 350);
}

function fetchGifs(query) {
    const grid = document.getElementById('gifGrid');
    if (!grid) return;
    const seq = ++gifRequestSeq;
    grid.innerHTML = '<div class="gif-picker-message">Loading…</div>';

    const endpoint = query ? `/api/giphy/search?q=${encodeURIComponent(query)}` : '/api/giphy/trending';
    fetch(apiUrl(endpoint))
        .then(r => r.json())
        .then(data => {
            if (seq !== gifRequestSeq) return; // superseded by a newer search
            if (data.error) {
                grid.innerHTML = `<div class="gif-picker-message">${escapeHtml(data.error)}</div>`;
                return;
            }
            renderGifGrid(data.gifs || []);
        })
        .catch(err => {
            if (seq !== gifRequestSeq) return;
            console.error('GIPHY fetch error:', err);
            grid.innerHTML = '<div class="gif-picker-message">Could not load GIFs.</div>';
        });
}

function renderGifGrid(gifs) {
    const grid = document.getElementById('gifGrid');
    if (!grid) return;
    grid.innerHTML = '';

    if (gifs.length === 0) {
        grid.innerHTML = '<div class="gif-picker-message">No GIFs found.</div>';
        return;
    }

    gifs.forEach(gif => {
        const item = document.createElement('div');
        item.className = 'gif-item';
        const img = document.createElement('img');
        img.src = safeUrl(gif.preview_url);
        img.alt = gif.title || 'GIF';
        img.loading = 'lazy';
        item.appendChild(img);
        item.onclick = () => sendGif(gif);
        grid.appendChild(item);
    });
}

function sendGif(gif) {
    const picker = document.getElementById('gifPicker');
    if (picker) picker.classList.add('hidden');

    // Sent straight over the socket, same as any other message — GIFs
    // reuse the existing file-message pipeline (image/gif mime type is
    // enough for the message list and shared-media panel to render it
    // like any other image), just with an external GIPHY URL instead of
    // an uploaded file.
    socket.emit('send_message', {
        sender: currentUser,
        content: '',
        channel: currentChannel,
        type: 'gif',
        file: {
            url: gif.url,
            filename: `${(gif.title || 'giphy').slice(0, 60)}.gif`,
            size: 0,
            mime_type: 'image/gif'
        }
    });
}

// Close GIF picker when clicking outside
document.addEventListener('click', (e) => {
    const picker = document.getElementById('gifPicker');
    const gifBtn = document.querySelector('.gif-btn');
    if (picker && gifBtn && !picker.contains(e.target) && e.target !== gifBtn && !picker.classList.contains('hidden')) {
        picker.classList.add('hidden');
    }
});
