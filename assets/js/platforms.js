// Verified platform rules. Every outcome offered here is one the platform itself supports.
// Sources were read on the date in `verified`. Re check each source before changing an entry.
window.AFTERSTATE_PLATFORMS = [
  {
    id: 'instagram', name: 'Instagram',
    does: 'Instagram can memorialize the profile or remove it. It never gives anyone the login, family included.',
    needs: ['Proof of death, such as a death certificate or an obituary link'],
    outcomes: [
      { id: 'memorialize', label: 'Keep it as a memorial', request: 'memorialize the account', form: 'https://help.instagram.com/264154560391256' },
      { id: 'remove', label: 'Remove the account', request: 'remove the account', form: 'https://help.instagram.com/1401073473505873', needs: ['Proof that you are immediate family, such as a birth certificate'] }
    ],
    source: 'Instagram Help Center', verified: '2026-12-15'
  },
  {
    id: 'facebook', name: 'Facebook',
    does: 'A memorialized profile shows "Remembering" next to the name. A legacy contact you choose in Facebook can look after it, or Meta deletes it on request.',
    needs: ['Proof of death, such as a death certificate or an obituary link'],
    outcomes: [
      { id: 'memorialize', label: 'Memorialize it', request: 'memorialize the account', form: 'https://www.facebook.com/help/150486848354038' },
      { id: 'delete', label: 'Delete the account', request: 'delete the account', form: 'https://www.facebook.com/help/1518259735093203', needs: ['Proof that you are immediate family or the executor'] }
    ],
    actNow: 'Choose a legacy contact in Facebook settings now. Only you can do this.',
    source: 'Meta Help Center and Transparency Center', verified: '2026-12-15'
  },
  {
    id: 'google', name: 'Google',
    does: 'After a review, Google may share some account data with family and can close the account. It never shares passwords, and closing is permanent.',
    needs: ['A government ID of the person asking', 'The death certificate, with an English translation if needed'],
    outcomes: [
      { id: 'data_then_close', label: 'Save the data first, then close', request: 'provide the account data to the family and then close the account', form: 'https://support.google.com/accounts/troubleshooter/6357590' },
      { id: 'close', label: 'Close the account', request: 'close the account', form: 'https://support.google.com/accounts/troubleshooter/6357590' }
    ],
    actNow: 'Set up Inactive Account Manager in your Google account now. It works without anyone filing a request.',
    source: 'Google Account Help', verified: '2026-12-15'
  },
  {
    id: 'apple', name: 'Apple',
    does: 'Apple opens iCloud photos, notes, mail and files to a Legacy Contact for three years, then deletes the account. Passwords, purchases and payment details are not shared.',
    needs: ['The access key you created for your Legacy Contact', 'The death certificate'],
    outcomes: [
      { id: 'legacy_access', label: 'Give my Legacy Contact access', request: 'grant Legacy Contact access to the account data', form: 'https://support.apple.com/en-us/102431' }
    ],
    actNow: 'Add a Legacy Contact on your iPhone now and share the access key. Apple needs that key.',
    actNowLink: 'https://support.apple.com/en-us/102631',
    source: 'Apple Support', verified: '2026-12-15'
  },
  {
    id: 'netflix', name: 'Netflix',
    does: 'A friend or family member can cancel the membership. Without access to the account, Netflix asks for the account email or phone and the payment details in use.',
    needs: ['The email or phone number on the account', 'The payment details used for the membership'],
    outcomes: [
      { id: 'cancel', label: 'Cancel the membership', request: 'cancel the membership', form: 'https://help.netflix.com/en/node/110165' }
    ],
    source: 'Netflix Help Center', verified: '2026-12-15'
  },
  {
    id: 'paypal', name: 'PayPal',
    does: 'Only the executor or administrator of the estate can close the account. The balance is paid out by check or to the linked bank account.',
    needs: ['The death certificate', 'Photo ID of the executor', 'The will or court papers naming the executor'],
    outcomes: [
      { id: 'close', label: 'Close it and pay out the balance', request: 'close the account and pay out the remaining balance to the estate', form: 'https://www.paypal.com/us/cshelp/article/how-do-i-close-the-paypal-account-of-a-deceased-relative-help220' }
    ],
    source: 'PayPal Help Center', verified: '2026-12-15'
  },
  {
    id: 'coinbase', name: 'Coinbase',
    does: 'Coinbase transfers the account to the person named in the estate documents. A personal account cannot name a beneficiary.',
    needs: ['The death certificate', 'Probate or estate documents', 'Photo ID of the person receiving the assets', 'A signed transfer letter'],
    outcomes: [
      { id: 'transfer', label: 'Transfer the assets to my estate', request: 'transfer the account assets according to the estate documents', form: 'https://help.coinbase.com/en/coinbase/managing-my-account/other/how-do-i-gain-access-to-a-deceased-family-members-coinbase-account' }
    ],
    source: 'Coinbase Help', verified: '2026-12-15'
  }
];

window.AFTERSTATE_PLATFORM = function (id) {
  return window.AFTERSTATE_PLATFORMS.find(function (p) { return p.id === id; }) || null;
};

// Documents for one chosen outcome: the platform's common list plus the outcome's own.
window.AFTERSTATE_NEEDS = function (platformId, outcomeId) {
  var p = window.AFTERSTATE_PLATFORM(platformId);
  if (!p) return [];
  var o = p.outcomes.find(function (x) { return x.id === outcomeId; });
  return p.needs.concat((o && o.needs) || []);
};

// The letter a trusted contact sends with the platform's own form. English, because the platforms read English.
window.AFTERSTATE_LETTER = function (opts) {
  var p = window.AFTERSTATE_PLATFORM(opts.platformId);
  if (!p) return '';
  var o = p.outcomes.find(function (x) { return x.id === opts.outcome; }) || p.outcomes[0];
  var lines = [
    'To the ' + p.name + ' support team,',
    '',
    'I am writing about the ' + p.name + ' account of ' + (opts.ownerName || '[full name]') + ', who has passed away.' +
      (opts.accountHint ? ' The account is registered to ' + opts.accountHint + '.' : ''),
    'In their own written plan, they asked that you ' + o.request + '. I am asking you to do this.',
    'I am ' + (opts.contactName || '[your name]') + (opts.relationship ? ', their ' + opts.relationship.toLowerCase() : '') + '.',
    'I have attached: ' + window.AFTERSTATE_NEEDS(p.id, o.id).join('; ') + '.',
    '',
    'Thank you for your help.',
    '',
    opts.contactName || '[your name]'
  ];
  return lines.join('\n');
};
