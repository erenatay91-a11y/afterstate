// The platform catalog: every account a plan can hold, grouped by category.
//
// Two kinds of entry:
//   checked:   the outcomes, documents and links were read on the platform's own help pages on the date in `verified`.
//   unchecked: no `verified` date. The outcomes are only the safe, general ones (ask to close, cancel, request data,
//              leave it), and the family is told to follow the platform's own process.
// Re check a source before changing a checked entry. Never add an outcome a platform does not offer.
(function () {
  // Documents, written once and reused.
  var D = {
    death: 'Proof of death: the death certificate (in Turkey, the death record from e-Devlet)',
    id: 'Photo ID of the person sending the request',
    relation: 'Proof that you are close family, such as a birth or marriage certificate',
    estate: 'Proof that you act for the estate: the certificate of inheritance or court papers',
    court: 'A court order. Many platforms share data only with one',
    login: 'The email, phone number or username on the account',
    payment: 'The payment details used for the subscription',
    obituary: 'A link to an obituary or a news item, if there is one',
    devices: 'Their phone and computer, if the account is still signed in there'
  };

  // Outcomes the owner can choose. `request` goes into the letter.
  var O = {
    memorialize: { label: 'Keep it as a memorial', request: 'memorialize the account', needs: ['death'] },
    delete: { label: 'Delete the account', request: 'delete the account', needs: ['death', 'relation', 'id'] },
    close: { label: 'Ask them to close the account', request: 'close the account', needs: ['death', 'relation', 'id'] },
    deactivate: { label: 'Deactivate the account', request: 'deactivate the account', needs: ['death', 'id'] },
    cancel: { label: 'Cancel the subscription', request: 'cancel the subscription and stop all charges', needs: ['death', 'login', 'payment'] },
    data: { label: 'Save my data for my family', request: 'provide a copy of the account data to the family', needs: ['death', 'id', 'estate', 'court'] },
    data_then_close: { label: 'Save the data first, then close', request: 'provide the account data to the family and then close the account', needs: ['death', 'id', 'estate'] },
    legacy: { label: 'Let my legacy contact in', request: 'give my legacy contact the access I set up', needs: ['death'] },
    transfer: { label: 'Pay out or transfer to my heirs', request: 'transfer the account balance and assets to the estate', needs: ['death', 'estate', 'id'] },
    transfer_line: { label: 'Move the number to a family member', request: 'transfer the phone line to the heir', needs: ['death', 'estate', 'id'] },
    ownership: { label: 'Hand ownership to my heirs', request: 'transfer ownership to the person named in the estate documents', needs: ['death', 'estate', 'id'] },
    notify: { label: 'Tell my employer or team', request: 'note that the account holder has died', needs: ['death'] },
    wallet: { label: 'Tell my family where the wallet is', request: '', needs: [], noLetter: true },
    keep: { label: 'Leave it as it is', request: '', needs: [], noLetter: true }
  };

  var CATEGORIES = [
    { id: 'social', label: 'Social media' },
    { id: 'messaging', label: 'Messaging' },
    { id: 'email', label: 'Email' },
    { id: 'cloud', label: 'Cloud, photos and files' },
    { id: 'streaming', label: 'Streaming and subscriptions' },
    { id: 'music', label: 'Music and books' },
    { id: 'shopping', label: 'Shopping and travel' },
    { id: 'finance', label: 'Banks and payments' },
    { id: 'crypto', label: 'Crypto and blockchain' },
    { id: 'gaming', label: 'Gaming' },
    { id: 'work', label: 'Work and productivity' },
    { id: 'business', label: 'Creator and business' },
    { id: 'phone', label: 'Phone and internet' },
    { id: 'dating', label: 'Dating' },
    { id: 'other', label: 'Other' }
  ];

  // Safe outcomes for an unchecked platform, by category.
  var DEFAULTS = {
    social: ['close', 'data', 'keep'], messaging: ['close', 'keep'], email: ['close', 'data', 'keep'],
    cloud: ['data_then_close', 'close', 'keep'], streaming: ['cancel', 'keep'], music: ['cancel', 'close', 'keep'],
    shopping: ['close', 'cancel', 'keep'], finance: ['transfer', 'close', 'keep'], crypto: ['transfer', 'keep'],
    gaming: ['close', 'cancel', 'keep'], work: ['notify', 'close', 'keep'], business: ['ownership', 'close', 'keep'],
    phone: ['transfer_line', 'cancel', 'keep'], dating: ['delete', 'keep'], other: ['close', 'keep']
  };

  var V = '2026-12-15';
  var GOOGLE = 'https://support.google.com/accounts/troubleshooter/6357590';
  var GOOGLE_IAM = 'https://myaccount.google.com/inactive';
  var MS = 'https://support.microsoft.com/en-us/topic/ebbd2860-917e-4b39-9913-212362da6b2f';
  var AMZ = 'https://www.amazon.com/gp/help/customer/display.html?nodeId=TzcJJiVFnIi3pG2yDA';
  var IG_MEM = 'https://help.instagram.com/264154560391256';
  var IG_DEL = 'https://help.instagram.com/1401073473505873';
  var FB_MEM = 'https://www.facebook.com/help/150486848354038';
  var FB_DEL = 'https://www.facebook.com/help/1518259735093203';
  var APPLE = 'https://support.apple.com/en-us/102431';
  var APPLE_SETUP = 'https://support.apple.com/en-us/102631';

  // [id, name, category, extra]. extra may hold: outcomes, help, forms {outcome: url}, does, needs {outcome: [doc keys]},
  // actNow, actNowLink, verified, source, wallet.
  var LIST = [
    // ---------------------------------------------------------------- social
    ['instagram', 'Instagram', 'social', {
      outcomes: ['memorialize', 'delete', 'keep'],
      does: 'Instagram can memorialize the profile or remove it. It never gives anyone the login, family included.',
      forms: { memorialize: IG_MEM, delete: IG_DEL }, needs: { memorialize: ['death', 'obituary'], delete: ['death', 'relation'] },
      verified: V, source: 'Instagram Help Center'
    }],
    ['facebook', 'Facebook', 'social', {
      outcomes: ['memorialize', 'delete', 'keep'],
      does: 'A memorialized profile shows "Remembering" next to the name. A legacy contact you choose in Facebook can look after it, or Meta deletes it on request.',
      forms: { memorialize: FB_MEM, delete: FB_DEL }, needs: { memorialize: ['death', 'obituary'], delete: ['death', 'estate'] },
      actNow: 'Choose a legacy contact in Facebook settings now. Only you can do this.',
      verified: V, source: 'Meta Help Center'
    }],
    ['threads', 'Threads', 'social', {
      outcomes: ['memorialize', 'delete', 'keep'],
      does: 'Threads runs on your Instagram account, so Instagram’s memorial and removal requests cover it.',
      forms: { memorialize: IG_MEM, delete: IG_DEL }, needs: { memorialize: ['death', 'obituary'], delete: ['death', 'relation'] },
      verified: V, source: 'Instagram Help Center'
    }],
    ['twitter', 'X (Twitter)', 'social', {
      outcomes: ['deactivate', 'keep'],
      does: 'X only deactivates the account, at the request of close family or the estate. There is no memorial and nobody gets access. X Premium bought in an app store must be cancelled there.',
      forms: { deactivate: 'https://help.x.com/en/forms/account-access/deactivate-or-close-account/deactivate-account-for-deceased' },
      help: 'https://help.x.com/en/rules-and-policies/contact-x-about-a-deceased-family-members-account',
      needs: { deactivate: ['death', 'id', 'login'] }, verified: V, source: 'X Help Center'
    }],
    ['linkedin', 'LinkedIn', 'social', {
      outcomes: ['memorialize', 'close', 'keep'],
      does: 'LinkedIn can add a memorial badge to the profile, or close it at the request of the person who legally represents the estate. It offers no copy of the data, so save anything worth keeping first.',
      help: 'https://www.linkedin.com/help/linkedin/answer/a1336663',
      forms: { memorialize: 'https://www.linkedin.com/help/linkedin/answer/2842', close: 'https://www.linkedin.com/help/linkedin/answer/2842' },
      needs: { memorialize: ['obituary'], close: ['death', 'estate'] }, verified: V, source: 'LinkedIn Help'
    }],
    ['tiktok', 'TikTok', 'social', {
      outcomes: ['memorialize', 'delete', 'keep'],
      does: 'TikTok has announced memorial and legacy options, but we could not open its own help pages to confirm the steps. Your family contacts TikTok support with the documents below.',
      needs: { memorialize: ['death', 'relation', 'login'], delete: ['death', 'relation', 'login'] }
    }],
    ['snapchat', 'Snapchat', 'social', {
      outcomes: ['close', 'keep'],
      does: 'Snapchat has no memorial and gives nobody access. Without the login, the family can only report the death; the account stays until Snapchat removes it for inactivity.',
      forms: { close: 'https://help.snapchat.com/hc/en-us/articles/27504454933908-I-d-like-to-report-an-account-of-a-person-who-passed-away' },
      needs: { close: ['death', 'login'] }, verified: V, source: 'Snapchat Support'
    }],
    ['youtube', 'YouTube', 'social', {
      outcomes: ['data_then_close', 'close', 'keep'],
      does: 'YouTube is part of your Google account. Google may share some content with family after a review and can close the account. It never shares passwords.',
      forms: { data_then_close: GOOGLE, close: GOOGLE }, needs: { data_then_close: ['death', 'id', 'court'], close: ['death', 'id'] },
      actNow: 'Set up Google’s Inactive Account Manager now. It can share your YouTube data with people you pick.', actNowLink: GOOGLE_IAM,
      verified: V, source: 'Google Account Help'
    }],
    ['pinterest', 'Pinterest', 'social', {
      outcomes: ['delete', 'keep'],
      does: 'Pinterest deletes the account when the family sends proof, such as an obituary or the death certificate. It never shares the login or account details.',
      help: 'https://help.pinterest.com/en-gb/node/1076', needs: { delete: ['death', 'obituary'] },
      verified: V, source: 'Pinterest Help Center'
    }],
    ['reddit', 'Reddit', 'social'], ['tumblr', 'Tumblr', 'social'],
    ['bluesky', 'Bluesky', 'social'], ['mastodon', 'Mastodon', 'social'], ['flickr', 'Flickr', 'social'],
    ['vimeo', 'Vimeo', 'social'], ['vk', 'VK', 'social'], ['eksi', 'Ekşi Sözlük', 'social'],
    ['medium', 'Medium', 'social', {
      outcomes: ['close', 'keep'],
      does: 'Medium closes the account and stops any subscription billing for an authorized representative. It asks who you are and how you are related, plus the death certificate.',
      help: 'https://help.medium.com/hc/en-us/articles/360007084114-Deceased-or-incapacitated-user-policy',
      needs: { close: ['death', 'id', 'relation', 'login'] }, verified: V, source: 'Medium Help Center'
    }], ['strava', 'Strava', 'social'], ['goodreads', 'Goodreads', 'social'],

    // ---------------------------------------------------------------- messaging
    ['whatsapp', 'WhatsApp', 'messaging', {
      outcomes: ['close', 'keep'],
      does: 'WhatsApp gives nobody access, and unused accounts are deleted after a long time. We could not open its own help pages to confirm the steps, so your family contacts WhatsApp support with the documents below.',
      help: 'https://faq.whatsapp.com/828406668498455', needs: { close: ['death', 'login'] }
    }],
    ['discord', 'Discord', 'messaging', {
      outcomes: ['delete', 'keep'],
      does: 'Discord gives nobody access and has no memorial. It deletes the account if the family sends proof. Accounts unused for two years may be deleted anyway.',
      forms: { delete: 'https://support.discord.com/hc/en-us/requests/new' }, help: 'https://support.discord.com/hc/en-us/articles/19872987802263',
      needs: { delete: ['death', 'relation', 'id', 'login'] }, verified: V, source: 'Discord Support'
    }],
    ['telegram', 'Telegram', 'messaging', {
      outcomes: ['keep'],
      does: 'Telegram has no process for families and gives nobody access. An unused account deletes itself after the period chosen in its settings, and deleting it on purpose needs the account itself.',
      help: 'https://telegram.org/faq', verified: V, source: 'Telegram FAQ'
    }],
    ['signal', 'Signal', 'messaging', { outcomes: ['keep'], does: 'Signal keeps almost nothing on its servers and has no process for families. Messages live only on the phone.' }],
    ['messenger', 'Messenger', 'messaging', {
      outcomes: ['memorialize', 'delete', 'keep'],
      does: 'Messenger belongs to your Facebook account, so Facebook’s memorial and deletion requests cover it.',
      forms: { memorialize: FB_MEM, delete: FB_DEL }, needs: { memorialize: ['death', 'obituary'], delete: ['death', 'estate'] },
      verified: V, source: 'Meta Help Center'
    }],
    ['skype', 'Skype and Teams (personal)', 'messaging', {
      outcomes: ['close', 'keep'],
      does: 'Part of your Microsoft account. The family can close it only with the login. Without it, Microsoft closes the account after two years without use.',
      help: MS, needs: { close: ['login', 'devices'] }, verified: V, source: 'Microsoft Support'
    }],
    ['wechat', 'WeChat', 'messaging'], ['viber', 'Viber', 'messaging'], ['bip', 'BiP', 'messaging'], ['line', 'LINE', 'messaging'],

    // ---------------------------------------------------------------- email
    ['gmail', 'Gmail and Google account', 'email', {
      outcomes: ['data_then_close', 'close', 'keep'],
      does: 'After a review, Google may share some account content with family and can close the account. It never shares passwords, and closing is permanent.',
      forms: { data_then_close: GOOGLE, close: GOOGLE }, needs: { data_then_close: ['death', 'id', 'court'], close: ['death', 'id'] },
      actNow: 'Set up Inactive Account Manager in your Google account now. It works without anyone filing a request.', actNowLink: GOOGLE_IAM,
      verified: V, source: 'Google Account Help'
    }],
    ['outlook', 'Outlook and Hotmail', 'email', {
      outcomes: ['close', 'keep'],
      does: 'Microsoft gives no access without a court order. With the login the family can close it themselves. Without it, Outlook is frozen after one year and the account closes after two.',
      help: MS, forms: { close: 'https://support.microsoft.com/en-us/accounts-billing/manage/how-to-close-your-microsoft-account' },
      needs: { close: ['login', 'devices'] }, verified: V, source: 'Microsoft Support'
    }],
    ['yahoo', 'Yahoo Mail', 'email', {
      outcomes: ['close', 'cancel', 'keep'],
      does: 'Yahoo closes the account or stops billing on request. It never gives the login. These forms serve US accounts only; for other accounts write to Yahoo support.',
      help: 'https://help.yahoo.com/kb/sln2021.html',
      forms: { close: 'https://vzmmemberservices.my.salesforce-sites.com/?fc=yclosedc', cancel: 'https://vzmmemberservices.my.salesforce-sites.com/?fc=ysusdc' },
      needs: { close: ['death'], cancel: ['death'] }, verified: V, source: 'Yahoo Help'
    }],
    ['icloud_mail', 'iCloud Mail', 'email', {
      outcomes: ['legacy', 'keep'],
      does: 'Covered by your Apple account. A Legacy Contact you add gets your iCloud data, mail included, for three years.',
      forms: { legacy: APPLE }, needs: { legacy: ['death'] },
      actNow: 'Add a Legacy Contact on your iPhone now and share the access key.', actNowLink: APPLE_SETUP,
      verified: V, source: 'Apple Support'
    }],
    ['aol', 'AOL Mail', 'email', { help: 'https://help.aol.com/articles/options-available-if-an-account-owner-passes-away' }],
    ['proton', 'Proton Mail', 'email'], ['yandex', 'Yandex Mail', 'email'], ['zoho', 'Zoho Mail', 'email'], ['gmx', 'GMX', 'email'],
    ['custom_domain', 'Email on my own domain', 'email', { outcomes: ['data_then_close', 'close', 'keep'], does: 'The domain and the mailbox usually sit with two companies. Your family needs both, and the domain must be renewed or it lapses.' }],

    // ---------------------------------------------------------------- cloud
    ['google_drive', 'Google Drive and Photos', 'cloud', {
      outcomes: ['data_then_close', 'close', 'keep'],
      does: 'Part of your Google account. Google may share some files with family after a review, then close the account.',
      forms: { data_then_close: GOOGLE, close: GOOGLE }, needs: { data_then_close: ['death', 'id', 'court'], close: ['death', 'id'] },
      actNow: 'Set up Inactive Account Manager to share your files automatically.', actNowLink: GOOGLE_IAM,
      verified: V, source: 'Google Account Help'
    }],
    ['apple', 'Apple account and iCloud', 'cloud', {
      outcomes: ['legacy', 'keep'],
      does: 'Apple opens iCloud photos, notes, mail and files to a Legacy Contact for three years, then deletes the account. Passwords, purchases and payment details are not shared.',
      forms: { legacy: APPLE }, needs: { legacy: ['death'] },
      actNow: 'Add a Legacy Contact on your iPhone now and share the access key. Apple needs that key.', actNowLink: APPLE_SETUP,
      verified: V, source: 'Apple Support'
    }],
    ['onedrive', 'OneDrive', 'cloud', {
      outcomes: ['close', 'keep'],
      does: 'Microsoft shares files only under a court order. Without the login, OneDrive is frozen after one year and the files are deleted soon after. If the files matter, the family should copy them from your computer.',
      help: MS, needs: { close: ['login', 'devices'] }, verified: V, source: 'Microsoft Support'
    }],
    ['dropbox', 'Dropbox', 'cloud', {
      outcomes: ['data', 'keep'],
      does: 'Dropbox may give files to the family after a review, but only with a court order, and it does not promise to. The Dropbox folder on your computer often holds the same files.',
      forms: { data: 'https://www.dropbox.com/support' }, help: 'https://help.dropbox.com/account-settings/access-account-of-someone-who-passed-away',
      needs: { data: ['death', 'id', 'court', 'login', 'devices'] }, verified: V, source: 'Dropbox Help Center'
    }],
    ['amazon_photos', 'Amazon Photos', 'cloud', {
      outcomes: ['close', 'keep'],
      does: 'Part of your Amazon account. Closing it deletes the photos, so the family should download them first if they can sign in.',
      help: AMZ, needs: { close: ['death', 'estate', 'id', 'login'] }, verified: V, source: 'Amazon Help'
    }],
    ['box', 'Box', 'cloud'], ['mega', 'MEGA', 'cloud'], ['pcloud', 'pCloud', 'cloud'],
    ['yandex_disk', 'Yandex Disk', 'cloud'], ['backblaze', 'Backblaze', 'cloud'],

    // ---------------------------------------------------------------- streaming
    ['netflix', 'Netflix', 'streaming', {
      outcomes: ['cancel', 'keep'],
      does: 'A friend or family member can cancel the membership. Without access to the account, Netflix asks for the account email or phone and the payment details in use.',
      forms: { cancel: 'https://help.netflix.com/en/node/110165' }, needs: { cancel: ['login', 'payment'] },
      verified: V, source: 'Netflix Help Center'
    }],
    ['prime_video', 'Amazon Prime and Prime Video', 'streaming', {
      outcomes: ['cancel', 'close', 'keep'],
      does: 'With a death certificate, family can ask Amazon to cancel subscriptions. Only the estate’s representative can close the account, and purchased films are lost.',
      forms: { cancel: AMZ, close: AMZ }, needs: { cancel: ['death', 'login'], close: ['death', 'estate', 'id', 'login'] },
      verified: V, source: 'Amazon Help'
    }],
    ['youtube_premium', 'YouTube Premium', 'streaming', {
      outcomes: ['cancel', 'keep'],
      does: 'Billed through your Google account. Google’s deceased user request covers it, or the family can cancel the card it is charged to.',
      forms: { cancel: GOOGLE }, needs: { cancel: ['death', 'id'] }, verified: V, source: 'Google Account Help'
    }],
    ['adobe', 'Adobe Creative Cloud', 'streaming', {
      outcomes: ['cancel', 'close', 'keep'],
      does: 'Adobe cancels the plan or closes the account after a death. To close it, the executor or a power of attorney may be needed.',
      forms: { cancel: 'https://survey.adobe.com/jfe/form/SV_4ZtmRXB3s9kLfca', close: 'https://survey.adobe.com/jfe/form/SV_4ZtmRXB3s9kLfca' },
      needs: { cancel: ['death', 'login'], close: ['death', 'estate', 'login'] }, verified: V, source: 'Adobe Help'
    }],
    ['microsoft365', 'Microsoft 365', 'streaming', {
      outcomes: ['cancel', 'keep'],
      does: 'Microsoft does not cancel on request after a death. Family stops it by closing the card it is billed to or by asking the bank.',
      help: MS, needs: { cancel: ['payment'] }, verified: V, source: 'Microsoft Support'
    }],
    ['disney', 'Disney+', 'streaming', {
      outcomes: ['cancel', 'keep'],
      does: 'Disney+ describes no process for families. With the login, the subscription is cancelled on the account page; yearly plans need its help centre. If another company bills it, cancel there. Otherwise closing the card stops the charges.',
      forms: { cancel: 'https://help.disneyplus.com/en-GB/article/disneyplus-en-nl-cancel' }, needs: { cancel: ['login', 'payment'] },
      verified: V, source: 'Disney+ Help Centre'
    }], ['hbo', 'HBO Max', 'streaming'], ['apple_tv', 'Apple TV+ and Apple One', 'streaming'],
    ['exxen', 'Exxen', 'streaming'], ['gain', 'Gain', 'streaming'], ['tabii', 'tabii', 'streaming'], ['tod', 'TOD (beIN)', 'streaming'],
    ['dsmart', 'D-Smart', 'streaming'], ['mubi', 'MUBI', 'streaming'], ['paramount', 'Paramount+', 'streaming'], ['dazn', 'DAZN', 'streaming'],
    ['chatgpt', 'ChatGPT', 'streaming'], ['claude', 'Claude', 'streaming'], ['gym', 'Gym or fitness membership', 'streaming'],

    // ---------------------------------------------------------------- music and books
    ['audible', 'Audible', 'music', {
      outcomes: ['cancel', 'close', 'keep'],
      does: 'Audible runs on your Amazon account. Family can cancel the membership with a death certificate. Purchased books cannot be passed on and are lost when the account closes.',
      forms: { cancel: AMZ, close: AMZ }, needs: { cancel: ['death', 'login'], close: ['death', 'estate', 'id', 'login'] },
      verified: V, source: 'Amazon Help'
    }],
    ['kindle', 'Kindle', 'music', {
      outcomes: ['cancel', 'close', 'keep'],
      does: 'Kindle runs on your Amazon account. Ebooks cannot be passed on and are lost when the account closes. Kindle Unlimited can be cancelled with a death certificate.',
      forms: { cancel: AMZ, close: AMZ }, needs: { cancel: ['death', 'login'], close: ['death', 'estate', 'id', 'login'] },
      verified: V, source: 'Amazon Help'
    }],
    ['spotify', 'Spotify', 'music', {
      outcomes: ['cancel', 'keep'],
      does: 'Spotify describes no process for families. With the login, Premium is cancelled on the account page; on a Family plan only the plan manager can cancel. If a phone company bills it, cancel there. Otherwise closing the card stops the charges.',
      forms: { cancel: 'https://support.spotify.com/us/article/cancel-premium/' }, needs: { cancel: ['login', 'payment'] },
      verified: V, source: 'Spotify Support'
    }], ['apple_music', 'Apple Music', 'music'], ['youtube_music', 'YouTube Music', 'music'],
    ['deezer', 'Deezer', 'music'], ['fizy', 'fizy', 'music'], ['tidal', 'TIDAL', 'music'], ['storytel', 'Storytel', 'music'],

    // ---------------------------------------------------------------- shopping
    ['amazon', 'Amazon', 'shopping', {
      outcomes: ['cancel', 'close', 'keep'],
      does: 'With a death certificate, family can cancel subscriptions and recurring deliveries. Only the estate’s representative can close the account, which also ends Kindle, Audible, Photos and gift card balances.',
      forms: { cancel: AMZ, close: AMZ }, needs: { cancel: ['death', 'login'], close: ['death', 'estate', 'id', 'login'] },
      verified: V, source: 'Amazon Help'
    }],
    ['trendyol', 'Trendyol', 'shopping'], ['hepsiburada', 'Hepsiburada', 'shopping'], ['n11', 'n11', 'shopping'],
    ['getir', 'Getir', 'shopping'], ['yemeksepeti', 'Yemeksepeti', 'shopping'], ['ebay', 'eBay', 'shopping'],
    ['etsy', 'Etsy', 'shopping', {
      outcomes: ['close', 'data', 'keep'],
      does: 'Etsy gives nobody access, but its team closes the account and in some cases provides some of its content. It asks for proof such as the death certificate.',
      help: 'https://www.etsy.com/legal/policy/deceased-members/239384514748', needs: { close: ['death', 'login'], data: ['death', 'id', 'login'] },
      verified: V, source: 'Etsy House Rules'
    }], ['aliexpress', 'AliExpress', 'shopping'], ['temu', 'Temu', 'shopping'],
    ['uber', 'Uber', 'shopping'], ['airbnb', 'Airbnb', 'shopping'], ['booking', 'Booking.com', 'shopping'],
    ['airline_miles', 'Airline miles (Miles&Smiles and others)', 'shopping', { outcomes: ['transfer', 'close', 'keep'], does: 'Airlines decide whether miles pass to heirs. Some allow it with a certificate of inheritance, many do not.' }],

    // ---------------------------------------------------------------- finance
    ['bank', 'Bank accounts (any bank)', 'finance', {
      outcomes: ['transfer', 'keep'],
      does: 'Banks pay out to heirs through the estate. In Turkey that means the certificate of inheritance and the inheritance tax paperwork. Accounts are frozen when the bank learns of the death.',
      needs: { transfer: ['death', 'estate', 'id'] }
    }],
    ['paypal', 'PayPal', 'finance', {
      outcomes: ['transfer', 'keep'],
      does: 'Only the executor or administrator of the estate can close the account. The balance is paid out by check or to the linked bank account.',
      forms: { transfer: 'https://www.paypal.com/us/cshelp/article/how-do-i-close-the-paypal-account-of-a-deceased-relative-help220' },
      needs: { transfer: ['death', 'id', 'estate'] }, verified: V, source: 'PayPal Help Center'
    }],
    ['papara', 'Papara', 'finance'], ['wise', 'Wise', 'finance'], ['revolut', 'Revolut', 'finance'],
    ['ininal', 'ininal', 'finance'], ['midas', 'Midas', 'finance'],
    ['brokerage', 'Brokerage or investment account', 'finance', { outcomes: ['transfer', 'keep'], does: 'Shares and funds pass to heirs through the estate, usually with the certificate of inheritance.' }],
    ['insurance', 'Life insurance or private pension (BES)', 'finance', { outcomes: ['transfer', 'keep'], does: 'Beneficiaries claim directly from the insurer. Your family has to know that the policy exists.' }],
    ['credit_card', 'Credit cards', 'finance', { outcomes: ['close', 'keep'], does: 'The family tells the bank, the card is closed and any balance is settled through the estate. Closing the card also stops subscriptions billed to it.' }],

    // ---------------------------------------------------------------- crypto
    ['coinbase', 'Coinbase', 'crypto', {
      outcomes: ['transfer', 'keep'],
      does: 'Coinbase transfers the account to the person named in the estate documents. A personal account cannot name a beneficiary.',
      forms: { transfer: 'https://help.coinbase.com/en/coinbase/managing-my-account/other/how-do-i-gain-access-to-a-deceased-family-members-coinbase-account' },
      needs: { transfer: ['death', 'estate', 'id'] }, verified: V, source: 'Coinbase Help'
    }],
    ['binance', 'Binance', 'crypto', {
      outcomes: ['transfer', 'keep'],
      does: 'An heir opens their own Binance account and files an inheritance appeal. After review, Binance moves the assets to the beneficiary. It usually takes one to two months.',
      forms: { transfer: 'https://www.binance.com/en/my/risk/appeal?templateId=T192d41590' },
      help: 'https://www.binance.com/en/support/faq/detail/89413ec723d94a1d8fb038e3e1130e0a',
      needs: { transfer: ['death', 'estate', 'id', 'login'] }, verified: V, source: 'Binance Support'
    }],
    ['btcturk', 'BtcTurk', 'crypto'], ['paribu', 'Paribu', 'crypto'], ['bitlo', 'Bitlo', 'crypto'], ['okx', 'OKX', 'crypto'],
    ['kraken', 'Kraken', 'crypto'], ['bybit', 'Bybit', 'crypto'], ['kucoin', 'KuCoin', 'crypto'],
    ['metamask', 'MetaMask', 'crypto', { wallet: true }], ['ledger', 'Ledger', 'crypto', { wallet: true }],
    ['trezor', 'Trezor', 'crypto', { wallet: true }], ['trust_wallet', 'Trust Wallet', 'crypto', { wallet: true }],
    ['phantom', 'Phantom', 'crypto', { wallet: true }], ['exodus', 'Exodus', 'crypto', { wallet: true }],
    ['other_wallet', 'Other self custody wallet', 'crypto', { wallet: true }],
    ['nft', 'NFTs and blockchain domains (OpenSea, ENS)', 'crypto', { wallet: true }],

    // ---------------------------------------------------------------- gaming
    ['xbox', 'Xbox', 'gaming', {
      outcomes: ['close', 'cancel', 'keep'],
      does: 'Xbox is part of your Microsoft account. Family can close it with the login. Game Pass stops when the card it is billed to is closed.',
      help: MS, needs: { close: ['login', 'devices'], cancel: ['payment'] }, verified: V, source: 'Microsoft Support'
    }],
    ['steam', 'Steam', 'gaming'],
    ['playstation', 'PlayStation Network', 'gaming', {
      outcomes: ['close', 'keep'],
      does: 'PlayStation describes no process for families. Closing an account deletes everything on it, bought games included, after a 30 day freeze. Your family contacts PlayStation Support with the documents below.',
      help: 'https://www.playstation.com/en-us/support/account/close-account/', needs: { close: ['death', 'id', 'login'] },
      verified: V, source: 'PlayStation Support'
    }], ['nintendo', 'Nintendo', 'gaming'],
    ['epic', 'Epic Games', 'gaming'], ['battlenet', 'Battle.net', 'gaming'], ['ea', 'EA app', 'gaming'],
    ['roblox', 'Roblox', 'gaming'], ['riot', 'Riot Games', 'gaming'], ['twitch', 'Twitch', 'gaming'],

    // ---------------------------------------------------------------- work
    ['work_email', 'Work email and accounts', 'work', { outcomes: ['notify', 'keep'], does: 'Work accounts belong to the employer. The family only needs to tell HR, who closes them.' }],
    ['slack', 'Slack', 'work'], ['notion', 'Notion', 'work'],
    ['github', 'GitHub', 'work', {
      outcomes: ['ownership', 'cancel', 'keep'],
      does: 'GitHub works with next of kin, a successor you named, or a collaborator to move public repositories or cancel billing. It may ask for ID, the death certificate and proof of authority.',
      help: 'https://docs.github.com/en/site-policy/other-site-policies/github-deceased-user-policy',
      needs: { ownership: ['death', 'id', 'estate'], cancel: ['death', 'id'] },
      actNow: 'Name a successor in your GitHub account settings now.', verified: V, source: 'GitHub Docs'
    }],
    ['figma', 'Figma', 'work'],
    ['canva', 'Canva', 'work'], ['zoom', 'Zoom', 'work'], ['upwork', 'Upwork', 'work'], ['fiverr', 'Fiverr', 'work'],

    // ---------------------------------------------------------------- business
    ['domains', 'Domain names (GoDaddy, Namecheap and others)', 'business', { outcomes: ['ownership', 'keep'], does: 'A domain lapses if nobody renews it. Your family needs to know which registrar holds it and when it expires.' }],
    ['website', 'Website or hosting', 'business'], ['shopify', 'Shopify store', 'business'], ['stripe', 'Stripe', 'business'],
    ['patreon', 'Patreon', 'business'],
    ['substack', 'Substack', 'business', {
      outcomes: ['close', 'keep'],
      does: 'Substack cancels subscriptions and removes the account and its posts for family who prove their authority, such as with a will or estate letter, plus an obituary. It will not hand the publication over, change bank details or refund readers.',
      help: 'https://support.substack.com/hc/en-us/articles/4406784637460', needs: { close: ['death', 'estate', 'obituary'] },
      verified: V, source: 'Substack Help Center'
    }],
    ['youtube_channel', 'YouTube channel income', 'business'],
    ['meta_ads', 'Meta business and ads', 'business'], ['app_store_dev', 'App Store or Google Play developer', 'business'],

    // ---------------------------------------------------------------- phone
    ['turkcell', 'Turkcell', 'phone'], ['vodafone_tr', 'Vodafone Türkiye', 'phone'], ['turk_telekom', 'Türk Telekom', 'phone'],
    ['home_internet', 'Home internet', 'phone'], ['phone_other', 'Other mobile line', 'phone'],

    // ---------------------------------------------------------------- dating
    ['tinder', 'Tinder', 'dating'], ['bumble', 'Bumble', 'dating'], ['hinge', 'Hinge', 'dating'],

    // ---------------------------------------------------------------- other
    ['password_manager', 'Password manager (1Password, Bitwarden and others)', 'other', { outcomes: ['keep'], does: 'Some password managers have an emergency access feature. Set it up there yourself. Afterstate never stores passwords.' }],
    ['edevlet', 'e-Devlet', 'other', { outcomes: ['keep'], does: 'Nothing to close. Your family uses their own e-Devlet to get the death record and start the inheritance process.' }]
  ];

  // The 40 accounts people have most often. Shown first, and offered in the first time setup.
  var TOP = ['instagram', 'facebook', 'whatsapp', 'youtube', 'tiktok', 'twitter', 'linkedin', 'snapchat', 'pinterest', 'telegram',
    'messenger', 'discord', 'threads', 'gmail', 'outlook', 'yahoo', 'icloud_mail', 'apple', 'google_drive', 'onedrive',
    'dropbox', 'netflix', 'spotify', 'prime_video', 'disney', 'youtube_premium', 'microsoft365', 'adobe', 'amazon', 'paypal',
    'bank', 'credit_card', 'coinbase', 'binance', 'xbox', 'playstation', 'kindle', 'audible', 'github', 'etsy'];

  var WALLET_DOES = 'A self custody wallet has no company behind it. Nobody can recover it without the device or the recovery phrase. Keep them somewhere safe offline and tell your family where to look. Never write the phrase itself into Afterstate.';
  var PHONE_TIP = 'Many accounts send their sign in codes to this number. Keeping it alive helps your family with the rest of your plan.';

  var PLATFORMS = LIST.map(function (row) {
    var x = row[3] || {};
    var p = { id: row[0], name: row[1], cat: row[2], checked: !!x.verified };
    if (x.wallet) { p.outcomes = ['wallet', 'keep']; p.does = WALLET_DOES; }
    else {
      p.outcomes = x.outcomes || DEFAULTS[row[2]];
      p.does = x.does || ('We have not checked ' + row[1] + '’s own rules yet. Your family contacts ' + row[1] + ' support with the documents below, and ' + row[1] + ' decides what it allows.');
    }
    p.help = x.help || null;
    p.forms = x.forms || {};
    p.needsBy = x.needs || {};
    p.actNow = x.actNow || (row[2] === 'phone' ? PHONE_TIP : null);
    p.actNowLink = x.actNowLink || null;
    p.verified = x.verified || null;
    p.source = x.source || null;
    // The page we read: the help link, or the first form.
    p.sourceUrl = x.verified ? (x.src || x.help || Object.keys(p.forms).map(function (k) { return p.forms[k]; })[0] || null) : null;
    p.top = TOP.indexOf(row[0]) >= 0;
    return p;
  });

  var CUSTOM = /^custom_[a-z0-9]{4,30}$/;
  // Ids used before the catalog grew. The database migration renames saved rows; these keep old rows readable.
  var PLATFORM_ALIASES = { google: 'gmail' };
  var OUTCOME_ALIASES = { instagram: { remove: 'delete' }, apple: { legacy_access: 'legacy' }, paypal: { close: 'transfer' } };

  window.AFTERSTATE_DOCS = D;
  window.AFTERSTATE_OUTCOMES = O;
  window.AFTERSTATE_CATEGORIES = CATEGORIES;
  window.AFTERSTATE_PLATFORMS = PLATFORMS;
  window.AFTERSTATE_TOP = TOP;
  window.AFTERSTATE_CHECKED_ON = function (p) {
    if (!p || !p.verified) return '';
    return new Date(p.verified + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  window.AFTERSTATE_IS_CUSTOM = function (id) { return CUSTOM.test(id || ''); };

  // A platform by id. An account the owner typed in gets a plain entry with general outcomes.
  window.AFTERSTATE_PLATFORM = function (id, customName) {
    id = PLATFORM_ALIASES[id] || id;
    var p = PLATFORMS.find(function (x) { return x.id === id; });
    if (p) return p;
    if (!CUSTOM.test(id || '')) return null;
    return { id: id, name: customName || 'This account', cat: 'other', custom: true, checked: false,
      outcomes: ['close', 'cancel', 'data', 'keep'],
      does: 'You added this account yourself. Your family contacts its support with the documents below.',
      help: null, forms: {}, needsBy: {}, actNow: null, actNowLink: null, verified: null, source: null };
  };
  window.AFTERSTATE_OUTCOME = function (id) { return O[id] || null; };
  // The outcome to use for a saved choice: the saved one if the platform offers it, else its old name's successor, else the first.
  window.AFTERSTATE_OUTCOME_FOR = function (p, outcomeId) {
    var a = OUTCOME_ALIASES[p.id] && OUTCOME_ALIASES[p.id][outcomeId];
    if (p.outcomes.indexOf(outcomeId) >= 0) return outcomeId;
    if (a && p.outcomes.indexOf(a) >= 0) return a;
    return p.outcomes[0];
  };
  window.AFTERSTATE_FORM = function (p, outcomeId) { return (p.forms && p.forms[outcomeId]) || p.help || null; };

  // Documents for one chosen outcome.
  window.AFTERSTATE_NEEDS = function (platformId, outcomeId, customName) {
    var p = window.AFTERSTATE_PLATFORM(platformId, customName);
    var o = O[outcomeId];
    if (!p || !o) return [];
    var keys = (p.needsBy && p.needsBy[outcomeId]) || o.needs;
    return keys.map(function (k) { return D[k]; }).filter(Boolean);
  };

  // A name as people expect to read it: "eren atay" and "EREN ATAY" become "Eren Atay".
  // A name typed with its own mix of capitals ("Anna van der Berg") is left as it is. Display only; stored data is not changed.
  window.AFTERSTATE_NAME = function (s) {
    s = String(s || '').trim().replace(/\s+/g, ' ');
    if (!s) return '';
    var loc = /[çğıöşüÇĞİÖŞÜ]/.test(s) ? 'tr' : undefined;
    var low = s.toLocaleLowerCase(loc);
    if (s !== low && s !== s.toLocaleUpperCase(loc)) return s;
    return low.replace(/(^|[\s\-'’])(\S)/g, function (m, a, b) { return a + b.toLocaleUpperCase(loc); });
  };

  // The letter a trusted contact sends with the platform's own form. English, because the platforms read English.
  window.AFTERSTATE_LETTER = function (opts) {
    var p = window.AFTERSTATE_PLATFORM(opts.platformId, opts.customName);
    if (!p) return '';
    var oid = window.AFTERSTATE_OUTCOME_FOR(p, opts.outcome);
    var o = O[oid];
    if (!o || o.noLetter) return '';
    var docs = window.AFTERSTATE_NEEDS(p.id, oid, opts.customName);
    var owner = window.AFTERSTATE_NAME(opts.ownerName), me = window.AFTERSTATE_NAME(opts.contactName);
    return [
      'To the ' + p.name + ' support team,',
      '',
      'I am writing about the ' + p.name + (/ account$/i.test(p.name) ? '' : ' account') + ' of ' + (owner || '[full name]') + ', who has passed away.' +
        (opts.accountHint ? ' The account is registered to ' + opts.accountHint + '.' : ''),
      'In their own written plan, they asked that you ' + o.request + '. I am asking you to do this.',
      'I am ' + (me || '[your name]') + (opts.relationship ? ', their ' + opts.relationship.toLowerCase() : '') + '.',
      docs.length ? 'I have attached: ' + docs.join('; ') + '.' : null,
      '',
      'Thank you for your help.',
      '',
      me || '[your name]'
    ].filter(function (l) { return l !== null; }).join('\n');
  };

  // Search shared by the app and the public platform list.
  window.AFTERSTATE_MATCH = function (p, q) {
    q = (q || '').trim().toLocaleLowerCase('tr');
    if (!q) return true;
    var hay = (p.name + ' ' + p.id.replace(/_/g, ' ')).toLocaleLowerCase('tr');
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  };
})();
