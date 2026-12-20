"use strict";
(() => {
  // src/shared/constants.ts
  var DEFAULT_PERSONAL_INFO = {
    firstName: "",
    middleName: "",
    lastName: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    state: "",
    country: "",
    postalCode: ""
  };
  var DEFAULT_PROFESSIONAL_LINKS = {
    linkedinUrl: "",
    githubUrl: "",
    portfolioUrl: ""
  };
  var DEFAULT_USER_PROFILE = {
    personal: { ...DEFAULT_PERSONAL_INFO },
    education: [],
    employment: [],
    links: { ...DEFAULT_PROFESSIONAL_LINKS },
    workAuthorized: "",
    sponsorshipRequired: ""
  };
  var INITIAL_DETECTION_STATE = {
    platformId: "unknown",
    platformName: "Unknown",
    isSupported: false,
    isApplicationPage: false,
    pageType: "unsupported",
    reason: "Unsupported website or no active recruitment page detected.",
    url: ""
  };

  // src/adapters/greenhouseAdapter.ts
  var GREENHOUSE_BOARD_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*(?:boards|job-boards|my)(?:\.[a-z0-9-]+)*\.greenhouse\.io$/i;
  var GREENHOUSE_PORTAL_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*my(?:\.[a-z0-9-]+)*\.greenhouse\.io$/i;
  var GREENHOUSE_ACTION_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*greenhouse\.io$/i;
  var GREENHOUSE_APPLY_PATH_PATTERN = /(?:^|\/)(?:apply|application)(?:\/|$)/i;
  var GREENHOUSE_APPLY_HASH_PATTERN = /^#(?:app|application|application_form|application-form)$/i;
  var GREENHOUSE_JOB_PATH_PATTERN = /^\/(?:[^/]+\/jobs\/[^/]+|jobs\/[^/]+|view_job|embed\/job_app)/i;
  var GREENHOUSE_APPLICATION_SELECTORS = [
    "form#application_form",
    "form#application-form",
    'input[name="job_application[first_name]"]',
    'input[name^="job_application["]',
    "#application-form input#first_name",
    "#application-form input#email",
    "#application_form input#first_name",
    "form.application--form input#email"
  ];
  function parseHttpUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  function hasEmbeddedGreenhouseForm(doc) {
    if (typeof doc.querySelectorAll === "function") {
      const forms = doc.querySelectorAll("form[action]");
      for (const form of Array.from(forms)) {
        const action = form.getAttribute("action");
        if (action) {
          const parsedAction = parseHttpUrl(action);
          if (parsedAction && GREENHOUSE_ACTION_HOST_PATTERN.test(parsedAction.hostname)) {
            return true;
          }
        }
      }
      const iframes = doc.querySelectorAll("iframe[src]");
      for (const iframe of Array.from(iframes)) {
        const src = iframe.getAttribute("src");
        if (src) {
          const parsedSrc = parseHttpUrl(src);
          if (parsedSrc && GREENHOUSE_BOARD_HOST_PATTERN.test(parsedSrc.hostname)) {
            return true;
          }
        }
      }
    } else {
      const form = doc.querySelector("form#application_form, form[action]");
      const action = form?.getAttribute("action");
      if (action) {
        const parsedAction = parseHttpUrl(action);
        if (parsedAction && GREENHOUSE_ACTION_HOST_PATTERN.test(parsedAction.hostname)) {
          return true;
        }
      }
      const iframe = doc.querySelector("iframe[src]");
      const src = iframe?.getAttribute("src");
      if (src) {
        const parsedSrc = parseHttpUrl(src);
        if (parsedSrc && GREENHOUSE_BOARD_HOST_PATTERN.test(parsedSrc.hostname)) {
          return true;
        }
      }
    }
    return false;
  }
  var GreenhouseAdapter = class {
    id = "greenhouse";
    displayName = "Greenhouse";
    isSupportedUrl(url) {
      const parsed = parseHttpUrl(url);
      if (!parsed) {
        return false;
      }
      return GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname);
    }
    getPageSignals(doc, url) {
      const signals = [];
      const parsed = parseHttpUrl(url);
      if (parsed && GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname)) {
        signals.push(`hostname:${parsed.hostname}`);
        if (GREENHOUSE_APPLY_PATH_PATTERN.test(parsed.pathname) || GREENHOUSE_APPLY_HASH_PATTERN.test(parsed.hash)) {
          signals.push("path:application-route");
        } else if (GREENHOUSE_JOB_PATH_PATTERN.test(parsed.pathname)) {
          signals.push("path:job-posting");
        } else if (GREENHOUSE_PORTAL_HOST_PATTERN.test(parsed.hostname)) {
          signals.push("path:candidate-portal");
        } else {
          signals.push("path:job-board");
        }
      }
      if (doc) {
        for (const selector of GREENHOUSE_APPLICATION_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
        if (hasEmbeddedGreenhouseForm(doc)) {
          signals.push("dom:embedded-greenhouse-form");
        }
      }
      return signals;
    }
    detectFromUrl(url) {
      return this.evaluate(null, url);
    }
    detectFromDocument(doc, url) {
      return this.evaluate(doc, url);
    }
    evaluate(doc, url) {
      const parsed = parseHttpUrl(url);
      if (!parsed) {
        return this.unsupportedResult(url, "URL is missing or malformed.");
      }
      const isSupportedHost = GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname);
      const isPortalHost = GREENHOUSE_PORTAL_HOST_PATTERN.test(parsed.hostname);
      const signals = this.getPageSignals(doc, url);
      const hasDomApplicationForm = Boolean(
        doc && (GREENHOUSE_APPLICATION_SELECTORS.some((selector) => doc.querySelector(selector)) || hasEmbeddedGreenhouseForm(doc))
      );
      if (!isSupportedHost) {
        if (hasDomApplicationForm) {
          return {
            platformId: this.id,
            platformName: this.displayName,
            isSupported: true,
            isApplicationPage: true,
            pageType: "application",
            reason: "Embedded Greenhouse application form detected on this page.",
            url,
            signals
          };
        }
        return this.unsupportedResult(url, "URL does not match a supported Greenhouse domain.");
      }
      const hasUrlApplySignal = GREENHOUSE_APPLY_PATH_PATTERN.test(parsed.pathname) || GREENHOUSE_APPLY_HASH_PATTERN.test(parsed.hash);
      if (hasUrlApplySignal || hasDomApplicationForm) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: true,
          pageType: "application",
          reason: hasDomApplicationForm ? "Greenhouse domain and application form elements detected." : "Greenhouse application route (/apply) detected.",
          url,
          signals
        };
      }
      const isJobPosting = GREENHOUSE_JOB_PATH_PATTERN.test(parsed.pathname);
      if (isPortalHost && !isJobPosting) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: false,
          pageType: "portal",
          reason: "Greenhouse candidate portal detected, but no active job posting or application form was found.",
          url,
          signals
        };
      }
      return {
        platformId: this.id,
        platformName: this.displayName,
        isSupported: true,
        isApplicationPage: false,
        pageType: "job_board",
        reason: isJobPosting ? "Greenhouse job posting detected, but no active application form was found." : "Greenhouse job board detected. Open a job posting or application form.",
        url,
        signals
      };
    }
    unsupportedResult(url, reason) {
      return {
        platformId: "unknown",
        platformName: "Unknown",
        isSupported: false,
        isApplicationPage: false,
        pageType: "unsupported",
        reason,
        url,
        signals: []
      };
    }
  };

  // src/adapters/autofillUtils.ts
  var DISALLOWED_INPUT_TYPES = /* @__PURE__ */ new Set([
    "hidden",
    "checkbox",
    "radio",
    "file",
    "submit",
    "button",
    "reset",
    "image",
    "password"
  ]);
  var DEFAULT_ALLOWED_INPUT_TYPES = /* @__PURE__ */ new Set(["", "text"]);
  function escapeSelectorAttr(value) {
    return value.replace(/["\\]/g, "\\$&");
  }
  function normalizeLabelText(raw) {
    return raw.replace(/\*/g, " ").replace(/\(required\)|\brequired\b/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function queryElements(root, selector) {
    if (typeof root.querySelectorAll === "function") {
      return Array.from(root.querySelectorAll(selector));
    }
    const single = root.querySelector(selector);
    return single ? [single] : [];
  }
  function getAccessibleLabel(doc, input) {
    const ariaLabel = input.getAttribute?.("aria-label");
    if (ariaLabel && ariaLabel.trim()) {
      return ariaLabel.trim();
    }
    const labelledBy2 = input.getAttribute?.("aria-labelledby");
    if (labelledBy2 && labelledBy2.trim()) {
      const parts = labelledBy2.trim().split(/\s+/).map((id) => doc.querySelector(`#${escapeSelectorAttr(id)}`)?.textContent?.trim() ?? "").filter((text) => text.length > 0);
      if (parts.length > 0) {
        return parts.join(" ");
      }
    }
    if (input.id) {
      const explicitLabel = doc.querySelector(`label[for="${escapeSelectorAttr(input.id)}"]`);
      if (explicitLabel?.textContent?.trim()) {
        return explicitLabel.textContent.trim();
      }
    }
    const wrappingLabel = typeof input.closest === "function" ? input.closest("label") : null;
    if (wrappingLabel?.textContent?.trim()) {
      return wrappingLabel.textContent.trim();
    }
    const fieldWrapper = typeof input.closest === "function" ? input.closest('[data-automation-id^="formField-"]') : null;
    if (fieldWrapper && typeof fieldWrapper.querySelectorAll === "function") {
      const nestedInputs = fieldWrapper.querySelectorAll("input");
      if (nestedInputs.length === 1) {
        const formLabel = fieldWrapper.querySelector('[data-automation-id="formLabel"]') ?? fieldWrapper.querySelector("label");
        if (formLabel?.textContent?.trim()) {
          return formLabel.textContent.trim();
        }
      }
    }
    return "";
  }
  function isEligibleInputCandidate(doc, candidate, config) {
    const input = candidate;
    if (input.tagName && input.tagName.toUpperCase() !== "INPUT") {
      return false;
    }
    const rawType = (input.getAttribute?.("type") ?? input.type ?? "text").toLowerCase();
    if (DISALLOWED_INPUT_TYPES.has(rawType)) {
      return false;
    }
    const allowedTypes = config.allowedInputTypes ?? DEFAULT_ALLOWED_INPUT_TYPES;
    if (!allowedTypes.has(rawType)) {
      return false;
    }
    if (input.disabled || input.readOnly || input.hidden || input.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    const autocomplete = (input.getAttribute?.("autocomplete") ?? "").trim().toLowerCase();
    if (autocomplete && config.disallowedAutocomplete.has(autocomplete)) {
      return false;
    }
    const labelText = getAccessibleLabel(doc, input);
    const metadataToInspect = [
      input.id ?? "",
      input.name ?? "",
      input.getAttribute?.("data-automation-id") ?? "",
      input.getAttribute?.("aria-label") ?? "",
      labelText
    ].join(" ");
    if (config.negativePattern.test(metadataToInspect)) {
      return false;
    }
    return true;
  }
  function collectTierMatches(doc, selectors, config) {
    const unique = /* @__PURE__ */ new Set();
    let matchedSelector = "";
    for (const selector of selectors) {
      for (const el of queryElements(doc, selector)) {
        if (isEligibleInputCandidate(doc, el, config)) {
          if (!matchedSelector) {
            matchedSelector = selector;
          }
          unique.add(el);
        }
      }
    }
    return { elements: Array.from(unique), matchedSelector };
  }
  function findUniqueInputField(doc, config) {
    const tier1 = collectTierMatches(doc, config.tier1Selectors, config);
    if (tier1.elements.length === 1 && tier1.elements[0]) {
      return { status: "found", element: tier1.elements[0], matchedBy: tier1.matchedSelector };
    }
    if (tier1.elements.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    const tier2 = collectTierMatches(doc, config.tier2Selectors, config);
    if (tier2.elements.length === 1 && tier2.elements[0]) {
      return { status: "found", element: tier2.elements[0], matchedBy: tier2.matchedSelector };
    }
    if (tier2.elements.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    const labelMatches = /* @__PURE__ */ new Set();
    for (const el of queryElements(doc, "input")) {
      if (!isEligibleInputCandidate(doc, el, config)) {
        continue;
      }
      const normalizedLabel = normalizeLabelText(getAccessibleLabel(doc, el));
      if (normalizedLabel && config.exactLabelPattern.test(normalizedLabel)) {
        labelMatches.add(el);
      }
    }
    const resolved = Array.from(labelMatches);
    if (resolved.length === 1 && resolved[0]) {
      return { status: "found", element: resolved[0], matchedBy: `label:${config.field}` };
    }
    if (resolved.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    return {
      status: "not_found",
      reason: `${config.fieldLabel} field could not be identified.`
    };
  }
  function setInputValueAndDispatchEvents(input, value) {
    if (typeof input.focus === "function") {
      input.focus();
    }
    const prototypeSetter = typeof HTMLInputElement !== "undefined" && input instanceof HTMLInputElement ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set : void 0;
    if (prototypeSetter) {
      prototypeSetter.call(input, value);
    } else {
      input.value = value;
    }
    if (typeof input.dispatchEvent === "function" && typeof Event === "function") {
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  function populateMatchedField(doc, rawValue, config, emptyStatus = "missing_value") {
    const trimmedValue = rawValue.trim();
    if (!trimmedValue) {
      return {
        ok: false,
        status: emptyStatus,
        field: config.field,
        label: config.fieldLabel,
        message: `${config.fieldLabel} is missing from your profile.`
      };
    }
    const lookup = findUniqueInputField(doc, config);
    if (lookup.status !== "found") {
      return {
        ok: false,
        status: lookup.status === "ambiguous" ? "field_ambiguous" : "field_not_found",
        field: config.field,
        label: config.fieldLabel,
        message: lookup.reason
      };
    }
    const currentValue2 = (lookup.element.value ?? "").trim();
    if (currentValue2.length > 0) {
      return {
        ok: false,
        status: "already_populated",
        field: config.field,
        label: config.fieldLabel,
        message: "Field already contains a value.",
        matchedBy: lookup.matchedBy
      };
    }
    try {
      setInputValueAndDispatchEvents(lookup.element, trimmedValue);
      return {
        ok: true,
        status: "filled",
        field: config.field,
        label: config.fieldLabel,
        message: `${config.fieldLabel} filled successfully.`,
        matchedBy: lookup.matchedBy
      };
    } catch {
      return {
        ok: false,
        status: "failed",
        field: config.field,
        label: config.fieldLabel,
        message: "Autofill failed."
      };
    }
  }

  // src/adapters/workdayAdapter.ts
  var WORKDAY_JOBS_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*myworkdayjobs\.com$/i;
  var WORKDAY_PORTAL_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*myworkday\.com$/i;
  var WORKDAY_RECRUITING_PATH_PATTERN = /\/(?:recruiting|jobs?|careers|candidate|wday\/cxs|d\/task)(?:\/|$)/i;
  var WORKDAY_APPLICATION_PATH_PATTERN = /(?:^|\/)apply(?:\/|$)/i;
  var WORKDAY_APPLICATION_HASH_PATTERN = /^#\/?(?:.*\/)?apply(?:\/|\?|$)/i;
  var WORKDAY_APPLICATION_SELECTORS = [
    '[data-automation-id="applyManually"]',
    '[data-automation-id="workdayApplication"]',
    '[data-automation-id="applyFlow"]',
    '[data-automation-id="contactInformationPage"]',
    '[data-automation-id="myExperiencePage"]',
    '[data-automation-id="applicationQuestionsPage"]',
    '[data-automation-id="voluntaryDisclosuresPage"]',
    '[data-automation-id="selfIdentificationPage"]',
    '[data-automation-id^="formField-"]'
  ];
  var WORKDAY_RECRUITING_SELECTORS = [
    '[data-automation-id="jobPostingPage"]',
    '[data-automation-id="jobRequisitionTitle"]',
    '[data-automation-id="adventureButton"]',
    '[data-automation-id="jobPostingDescription"]'
  ];
  function parseHttpUrl2(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  var WorkdayAdapter = class {
    id = "workday";
    displayName = "Workday";
    isSupportedUrl(url) {
      const parsed = parseHttpUrl2(url);
      if (!parsed) {
        return false;
      }
      return WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname) || WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname);
    }
    getPageSignals(doc, url) {
      const signals = [];
      const parsed = parseHttpUrl2(url);
      if (parsed) {
        if (WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname)) {
          signals.push(`hostname:${parsed.hostname} (myworkdayjobs.com)`);
        } else if (WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname)) {
          signals.push(`hostname:${parsed.hostname} (myworkday.com)`);
        }
        if (WORKDAY_APPLICATION_PATH_PATTERN.test(parsed.pathname) || WORKDAY_APPLICATION_HASH_PATTERN.test(parsed.hash)) {
          signals.push("path:application-route");
        } else if (WORKDAY_RECRUITING_PATH_PATTERN.test(parsed.pathname)) {
          signals.push("path:recruitment-route");
        }
      }
      if (doc) {
        for (const selector of WORKDAY_APPLICATION_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
        for (const selector of WORKDAY_RECRUITING_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
      }
      return signals;
    }
    detectFromUrl(url) {
      return this.evaluate(null, url);
    }
    detectFromDocument(doc, url) {
      return this.evaluate(doc, url);
    }
    evaluate(doc, url) {
      const parsed = parseHttpUrl2(url);
      if (!parsed) {
        return this.unsupportedResult(url, "URL is missing or malformed.");
      }
      const isJobsHost = WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname);
      const isPortalHost = WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname);
      const signals = this.getPageSignals(doc, url);
      const hasDomApplicationSignal = Boolean(
        doc && WORKDAY_APPLICATION_SELECTORS.some((selector) => doc.querySelector(selector))
      );
      const hasDomRecruitingSignal = Boolean(
        doc && WORKDAY_RECRUITING_SELECTORS.some((selector) => doc.querySelector(selector))
      );
      if (!isJobsHost && !isPortalHost) {
        if (hasDomApplicationSignal) {
          return {
            platformId: this.id,
            platformName: this.displayName,
            isSupported: true,
            isApplicationPage: true,
            pageType: "application",
            reason: "Workday application form elements were detected on this page.",
            url,
            signals
          };
        }
        return this.unsupportedResult(url, "URL does not match a supported Workday domain.");
      }
      const hasUrlApplicationSignal = WORKDAY_APPLICATION_PATH_PATTERN.test(parsed.pathname) || WORKDAY_APPLICATION_HASH_PATTERN.test(parsed.hash);
      const hasUrlRecruitingSignal = WORKDAY_RECRUITING_PATH_PATTERN.test(parsed.pathname);
      if (hasUrlApplicationSignal || hasDomApplicationSignal) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: true,
          pageType: "application",
          reason: hasDomApplicationSignal ? "Workday domain and application form controls detected." : "Workday recruitment domain and application route (/apply) detected.",
          url,
          signals
        };
      }
      if (isJobsHost || hasUrlRecruitingSignal || hasDomRecruitingSignal) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: false,
          pageType: "job_board",
          reason: "Workday careers or job listing page detected. Open an application form to detect form fields.",
          url,
          signals
        };
      }
      return {
        platformId: this.id,
        platformName: this.displayName,
        isSupported: true,
        isApplicationPage: false,
        pageType: "portal",
        reason: "Workday tenant portal domain detected, but no recruitment or application page signals were found.",
        url,
        signals
      };
    }
    unsupportedResult(url, reason) {
      return {
        platformId: "unknown",
        platformName: "Unknown",
        isSupported: false,
        isApplicationPage: false,
        pageType: "unsupported",
        reason,
        url,
        signals: []
      };
    }
    autofillFirstName(doc, url, firstName) {
      return autofillWorkdayFirstName(doc, url, firstName, this);
    }
    autofillLastName(doc, url, lastName) {
      return autofillWorkdayLastName(doc, url, lastName, this);
    }
    autofillEmail(doc, url, email) {
      return autofillWorkdayEmail(doc, url, email, this);
    }
    autofillBasicFields(doc, url, values) {
      return autofillWorkdayFields(doc, url, values, this);
    }
  };
  var WORKDAY_FIRST_NAME_CONFIG = {
    field: "firstName",
    fieldLabel: "First Name",
    tier1Selectors: [
      'input[data-automation-id="legalNameSection_firstName"]',
      '[data-automation-id="legalNameSection_firstName"] input',
      '[data-automation-id="formField-legalNameSection_firstName"] input',
      'input[name="legalName--firstName"]',
      'input[id="legalName--firstName"]',
      'input[id="name--legalName--firstName"]'
    ],
    tier2Selectors: [
      'input[data-automation-id="firstName"]',
      '[data-automation-id="formField-firstName"] input',
      'input[autocomplete="given-name"]',
      'input[name="firstName"]',
      'input[id="firstName"]',
      'input[name="first_name"]',
      'input[id="first_name"]',
      'input[name="first-name"]',
      'input[id="first-name"]'
    ],
    exactLabelPattern: /^(?:legal\s+)?(?:first|given)\s*name$/i,
    negativePattern: /\b(?:last|middle|family|surname|full\s*name|fullname|preferred|emergency|reference|referral|manager|supervisor|email|phone|mobile|address|street|city|state|postal|zip|country)\b|(?:last|middle|family|surname|preferred)name/i,
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "family-name",
      "additional-name",
      "name",
      "email",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  var WORKDAY_LAST_NAME_CONFIG = {
    field: "lastName",
    fieldLabel: "Last Name",
    tier1Selectors: [
      'input[data-automation-id="legalNameSection_lastName"]',
      '[data-automation-id="legalNameSection_lastName"] input',
      '[data-automation-id="formField-legalNameSection_lastName"] input',
      'input[name="legalName--lastName"]',
      'input[id="legalName--lastName"]',
      'input[id="name--legalName--lastName"]'
    ],
    tier2Selectors: [
      'input[data-automation-id="lastName"]',
      '[data-automation-id="formField-lastName"] input',
      'input[autocomplete="family-name"]',
      'input[name="lastName"]',
      'input[id="lastName"]',
      'input[name="last_name"]',
      'input[id="last_name"]',
      'input[name="last-name"]',
      'input[id="last-name"]',
      'input[name="surname"]',
      'input[id="surname"]'
    ],
    exactLabelPattern: /^(?:legal\s+)?(?:last|family)\s*name$|^surname$/i,
    negativePattern: /\b(?:first|middle|given|full\s*name|fullname|preferred|emergency|reference|referral|manager|supervisor|guardian|spouse|email|phone|mobile|address|street|city|state|postal|zip|country)\b|(?:first|middle|given|preferred)name/i,
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "given-name",
      "additional-name",
      "name",
      "email",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  var WORKDAY_EMAIL_CONFIG = {
    field: "email",
    fieldLabel: "Email",
    tier1Selectors: [
      'input[data-automation-id="email"]',
      '[data-automation-id="email"] input',
      '[data-automation-id="formField-email"] input',
      'input[data-automation-id="contactInformation_email"]',
      '[data-automation-id="contactInformation_email"] input',
      'input[name="email"]',
      'input[id="email"]',
      'input[name="emailAddress"]',
      'input[id="emailAddress"]',
      'input[name="primaryEmail"]',
      'input[id="primaryEmail"]'
    ],
    tier2Selectors: [
      'input[autocomplete="email"]',
      'input[type="email"]',
      'input[name="email_address"]',
      'input[id="email_address"]',
      'input[name="email-address"]',
      'input[id="email-address"]'
    ],
    exactLabelPattern: /^(?:primary\s+)?e-?mail(?:\s+address)?$/i,
    negativePattern: /\b(?:secondary|alternate|alternative|other|backup|confirm|verify|reenter|re-enter|retype|emergency|reference|referral|manager|supervisor|recruiter|guardian|spouse|work\s*email|company\s*email|password|username|phone|mobile|first|last|middle|street\s*address|mailing\s*address|home\s*address|postal\s*address)\b|(?:secondary|alternate|alternative|backup|confirm|emergency|reference|referral|work|company|contact)email/i,
    allowedInputTypes: /* @__PURE__ */ new Set(["", "text", "email"]),
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "given-name",
      "family-name",
      "additional-name",
      "name",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  function isWorkdayApplicationPage(doc, url, adapter) {
    if (!adapter.isSupportedUrl(url)) {
      return false;
    }
    const detection = adapter.detectFromDocument(doc, url);
    return detection.platformId === "workday" && detection.isSupported && detection.isApplicationPage;
  }
  function autofillWorkdayFirstName(doc, url, firstName, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "firstName",
        label: "First Name",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return populateMatchedField(doc, firstName, WORKDAY_FIRST_NAME_CONFIG, "missing_first_name");
  }
  function autofillWorkdayLastName(doc, url, lastName, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "lastName",
        label: "Last Name",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return populateMatchedField(doc, lastName, WORKDAY_LAST_NAME_CONFIG, "missing_value");
  }
  var WORKDAY_ACCOUNT_EMAIL_SECTION_SELECTORS = [
    '[data-automation-id="formField-email"]',
    '[data-automation-id="formField-emailAddress"]',
    '[data-automation-id="email"]',
    '[data-automation-id="emailAddress"]',
    '[data-automation-id="emailSection"]',
    '[data-automation-id="emailAddressSection"]',
    '[data-automation-id="contactInformation_email"]',
    '[data-automation-id="contactInformation_emailAddress"]',
    '[data-automation-id="accountEmail"]'
  ];
  var ACCOUNT_EMAIL_LABEL_SELECTORS = [
    "label",
    '[data-automation-id="formLabel"]',
    "dt",
    "h2",
    "h3",
    "h4",
    "p",
    "span",
    "div"
  ];
  var ACCOUNT_EMAIL_LABEL_PATTERN = /^(?:(?:primary|account)\s+)?e-?mail(?:\s+address)?$/i;
  var ACCOUNT_EMAIL_TEXT_PATTERN = /(?:^|[\s:(<])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}(?:$|[\s:)>.,;])/i;
  var ACCOUNT_EMAIL_NEGATIVE_PATTERN = /(?:emergency|reference|referral|recruiter|secondary|alternate|alternative|backup|guardian|spouse)|\b(?:other\s*email|confirm|verify|reenter|re-enter|retype|manager|supervisor|hiring\s*(?:manager|team)|support|help|footer|privacy|legal\s*(?:notice|disclaimer)|work\s*email|company\s*email|corporate\s*email|contact\s*us)\b|(?:confirm|support|work|company|corporate)email/i;
  function isElementVisible(el) {
    const htmlEl = el;
    if (htmlEl.hidden === true || el.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    const inlineStyle = htmlEl.style;
    if (inlineStyle) {
      if (inlineStyle.display === "none" || inlineStyle.visibility === "hidden") {
        return false;
      }
    }
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function" && typeof Element !== "undefined" && el instanceof Element) {
      const computed = window.getComputedStyle(el);
      if (computed.display === "none" || computed.visibility === "hidden") {
        return false;
      }
    }
    return true;
  }
  function containerHasEditableEmailInput(doc, container) {
    if (typeof container.tagName === "string" && container.tagName.toUpperCase() === "INPUT") {
      return isEligibleInputCandidate(doc, container, WORKDAY_EMAIL_CONFIG);
    }
    if (typeof container.querySelectorAll === "function") {
      const inputs = container.querySelectorAll("input");
      for (const input of Array.from(inputs)) {
        if (isEligibleInputCandidate(doc, input, WORKDAY_EMAIL_CONFIG)) {
          return true;
        }
      }
    }
    return false;
  }
  function getElementMetadata(el) {
    return [
      el.id ?? "",
      el.getAttribute?.("data-automation-id") ?? "",
      el.getAttribute?.("aria-label") ?? "",
      el.className ?? ""
    ].join(" ");
  }
  function hasNegativeAccountEmailContext(el, textContent) {
    if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(getElementMetadata(el))) {
      return true;
    }
    if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(textContent)) {
      return true;
    }
    let ancestor = el.parentElement ?? null;
    for (let depth = 0; depth < 4 && ancestor; depth++) {
      if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(getElementMetadata(ancestor))) {
        return true;
      }
      ancestor = ancestor.parentElement ?? null;
    }
    return false;
  }
  function elementContainsPlainTextEmail(el) {
    if (!isElementVisible(el)) {
      return false;
    }
    const innerText = el.innerText;
    if (typeof innerText === "string" && ACCOUNT_EMAIL_TEXT_PATTERN.test(innerText)) {
      return true;
    }
    if (typeof el.querySelectorAll === "function") {
      const descendants = el.querySelectorAll("*");
      for (const desc of Array.from(descendants)) {
        if (!isElementVisible(desc)) {
          continue;
        }
        const childCount = desc.children?.length ?? 0;
        if (childCount === 0) {
          const leafText = (desc.textContent ?? "").trim();
          if (leafText && ACCOUNT_EMAIL_TEXT_PATTERN.test(leafText)) {
            return true;
          }
        }
      }
    }
    const childNodes = el.childNodes;
    if (childNodes && childNodes.length > 0) {
      for (let i = 0; i < childNodes.length; i++) {
        const node = childNodes[i];
        if (node?.nodeType === 3 && node.nodeValue && ACCOUNT_EMAIL_TEXT_PATTERN.test(node.nodeValue)) {
          return true;
        }
      }
    }
    const rawText = (el.textContent ?? "").trim();
    return rawText.length > 0 && ACCOUNT_EMAIL_TEXT_PATTERN.test(rawText);
  }
  function isCandidateEmailLabelElement(labelEl) {
    if (!isElementVisible(labelEl)) {
      return false;
    }
    const rawText = (labelEl.textContent ?? "").trim();
    if (!rawText || rawText.length > 60) {
      return false;
    }
    const childElements = labelEl.children;
    if (childElements && childElements.length > 2) {
      return false;
    }
    const normalized = normalizeLabelText(rawText);
    if (!normalized || !ACCOUNT_EMAIL_LABEL_PATTERN.test(normalized)) {
      return false;
    }
    return !hasNegativeAccountEmailContext(labelEl, rawText);
  }
  function isCompactReadOnlyEmailContainer(doc, container) {
    if (!isElementVisible(container) || containerHasEditableEmailInput(doc, container)) {
      return false;
    }
    const text = (container.textContent ?? "").trim();
    if (!text || text.length > 240) {
      return false;
    }
    if (hasNegativeAccountEmailContext(container, text)) {
      return false;
    }
    if (typeof container.querySelectorAll === "function") {
      if (container.querySelectorAll("input").length > 0) {
        return false;
      }
      const distinctLabels = container.querySelectorAll('label, [data-automation-id="formLabel"], dt');
      if (distinctLabels.length > 1) {
        return false;
      }
    }
    return true;
  }
  function detectWorkdayAccountEmailDisplay(doc) {
    for (const selector of WORKDAY_ACCOUNT_EMAIL_SECTION_SELECTORS) {
      for (const section of queryElements(doc, selector)) {
        if (!isElementVisible(section) || containerHasEditableEmailInput(doc, section)) {
          continue;
        }
        const text = (section.textContent ?? "").trim();
        if (!text || text.length > 240) {
          continue;
        }
        if (hasNegativeAccountEmailContext(section, text)) {
          continue;
        }
        if (elementContainsPlainTextEmail(section)) {
          return { found: true, matchedBy: `account-email:${selector}` };
        }
      }
    }
    for (const selector of ACCOUNT_EMAIL_LABEL_SELECTORS) {
      for (const labelEl of queryElements(doc, selector)) {
        if (!isCandidateEmailLabelElement(labelEl)) {
          continue;
        }
        const sibling = labelEl.nextElementSibling;
        if (sibling && isElementVisible(sibling) && !containerHasEditableEmailInput(doc, sibling)) {
          const siblingText = (sibling.textContent ?? "").trim();
          if (siblingText.length > 0 && siblingText.length <= 200 && !hasNegativeAccountEmailContext(sibling, siblingText) && elementContainsPlainTextEmail(sibling)) {
            return { found: true, matchedBy: `account-email:sibling:${selector}` };
          }
        }
        const parent = labelEl.parentElement;
        if (parent) {
          if (isCompactReadOnlyEmailContainer(doc, parent) && elementContainsPlainTextEmail(parent)) {
            return { found: true, matchedBy: `account-email:parent:${selector}` };
          }
          const parentSibling = parent.nextElementSibling;
          if (parentSibling && isElementVisible(parentSibling) && !containerHasEditableEmailInput(doc, parentSibling)) {
            const parentSiblingText = (parentSibling.textContent ?? "").trim();
            if (parentSiblingText.length > 0 && parentSiblingText.length <= 200 && !hasNegativeAccountEmailContext(parentSibling, parentSiblingText) && elementContainsPlainTextEmail(parentSibling)) {
              return { found: true, matchedBy: `account-email:parent-sibling:${selector}` };
            }
          }
          const grandParent = parent.parentElement;
          if (grandParent && isCompactReadOnlyEmailContainer(doc, grandParent) && elementContainsPlainTextEmail(grandParent)) {
            return { found: true, matchedBy: `account-email:grandparent:${selector}` };
          }
        }
      }
    }
    return { found: false };
  }
  function resolveAndPopulateWorkdayEmail(doc, email) {
    const editableLookup = findUniqueInputField(doc, WORKDAY_EMAIL_CONFIG);
    if (editableLookup.status === "ambiguous") {
      return {
        ok: false,
        status: "field_ambiguous",
        field: "email",
        label: "Email",
        message: editableLookup.reason
      };
    }
    if (editableLookup.status === "found") {
      return populateMatchedField(doc, email, WORKDAY_EMAIL_CONFIG, "missing_value");
    }
    const accountEmail = detectWorkdayAccountEmailDisplay(doc);
    if (accountEmail.found) {
      return {
        ok: true,
        status: "account_email_present",
        field: "email",
        label: "Email",
        message: "Already provided by Workday.",
        ...accountEmail.matchedBy ? { matchedBy: accountEmail.matchedBy } : {}
      };
    }
    if (!email.trim()) {
      return {
        ok: false,
        status: "missing_value",
        field: "email",
        label: "Email",
        message: "Email is missing from your profile."
      };
    }
    return {
      ok: false,
      status: "field_not_found",
      field: "email",
      label: "Email",
      message: "Email field could not be identified."
    };
  }
  function autofillWorkdayEmail(doc, url, email, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "email",
        label: "Email",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return resolveAndPopulateWorkdayEmail(doc, email);
  }
  function autofillWorkdayFields(doc, url, values, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        results: [
          {
            ok: false,
            status: "unsupported_page",
            field: "firstName",
            label: "First Name",
            message: "Unsupported page."
          },
          {
            ok: false,
            status: "unsupported_page",
            field: "lastName",
            label: "Last Name",
            message: "Unsupported page."
          },
          {
            ok: false,
            status: "unsupported_page",
            field: "email",
            label: "Email",
            message: "Unsupported page."
          }
        ]
      };
    }
    const results = [
      populateMatchedField(doc, values.firstName, WORKDAY_FIRST_NAME_CONFIG, "missing_first_name"),
      populateMatchedField(doc, values.lastName, WORKDAY_LAST_NAME_CONFIG, "missing_value"),
      resolveAndPopulateWorkdayEmail(doc, values.email)
    ];
    return {
      ok: results.some((item) => item.ok),
      results
    };
  }

  // src/adapters/registry.ts
  var ATS_ADAPTERS = [
    new WorkdayAdapter(),
    new GreenhouseAdapter()
  ];
  function createUnsupportedDetectionResult(url, reason = INITIAL_DETECTION_STATE.reason) {
    return {
      platformId: "unknown",
      platformName: "Unknown",
      isSupported: false,
      isApplicationPage: false,
      pageType: "unsupported",
      reason,
      url,
      signals: []
    };
  }
  function detectPlatformInDocument(doc, url) {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      return createUnsupportedDetectionResult("", "No page URL available for platform detection.");
    }
    for (const adapter of ATS_ADAPTERS) {
      const result = adapter.detectFromDocument(doc, trimmedUrl);
      if (result.isSupported) {
        return result;
      }
    }
    return createUnsupportedDetectionResult(
      trimmedUrl,
      "This website is not a supported Workday or Greenhouse recruitment platform."
    );
  }

  // src/automation/userControl.ts
  var editedFields = /* @__PURE__ */ new Set();
  var installed = false;
  var automationBusy = false;
  function fieldKey(el) {
    return el.getAttribute("id") || el.getAttribute("name") || el.getAttribute("data-automation-id") || "";
  }
  function setAutomationBusy(busy) {
    automationBusy = busy;
  }
  function isAutomationBusy() {
    return automationBusy;
  }
  function markFieldEdited(el) {
    const key = fieldKey(el);
    if (key) {
      editedFields.add(key);
    }
  }
  function wasManuallyEdited(fieldId, el) {
    if (editedFields.has(fieldId)) {
      return true;
    }
    if (el) {
      const key = fieldKey(el);
      return Boolean(key && editedFields.has(key));
    }
    return false;
  }
  function isUserEditing(el) {
    if (!el || typeof document === "undefined") {
      return false;
    }
    const active = document.activeElement;
    return Boolean(active && (active === el || el.contains(active)));
  }
  function installUserControlGuards(doc = document) {
    if (installed) {
      return;
    }
    installed = true;
    const onUserEdit = (event) => {
      if (!event.isTrusted || automationBusy) {
        return;
      }
      const target = event.target;
      if (target instanceof Element) {
        markFieldEdited(target);
      }
    };
    doc.addEventListener("input", onUserEdit, true);
    doc.addEventListener("change", onUserEdit, true);
    doc.addEventListener("focusin", onUserEdit, true);
  }

  // src/automation/filler.ts
  var SOURCE_EQUIVALENTS = [
    "company careers site",
    "careers website",
    "company website",
    "corporate website",
    "career portal",
    "company career site"
  ];
  function dispatch(el) {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    dispatch(el);
  }
  function searchableDocuments(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child) {
          documents.push(...searchableDocuments(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function findElement(doc, field) {
    for (const current of searchableDocuments(doc)) {
      if (field.selector) {
        const found = current.querySelector(field.selector);
        if (found) {
          return found;
        }
      }
      const byId = current.getElementById(field.field_id);
      if (byId) {
        return byId;
      }
      const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(field.field_id) : field.field_id.replace(/["\\]/g, "\\$&");
      const byName = current.querySelector(`[name="${escaped}"]`);
      if (byName) {
        return byName;
      }
      const inputs = Array.from(current.querySelectorAll('input, textarea, select, [role="combobox"], [contenteditable="true"]'));
      const labelled = inputs.find((el) => {
        const label = (el.getAttribute("aria-label") || el.getAttribute("name") || el.id || "").toLowerCase();
        return label && field.question_text.toLowerCase().includes(label);
      });
      if (labelled) {
        return labelled;
      }
    }
    return null;
  }
  function fillSelect(select, value) {
    const options = Array.from(select.options);
    const normalized = value.trim().toLowerCase();
    const match = options.find((opt) => opt.text.trim() === value || opt.value === value) || options.find((opt) => opt.text.trim().toLowerCase() === normalized || opt.value.toLowerCase() === normalized) || options.find((opt) => sourceMatches(opt.text, value)) || options.find((opt) => {
      const text = opt.text.trim().toLowerCase();
      if (normalized === "yes" || normalized === "true") {
        return text === "yes" || text.startsWith("yes");
      }
      if (normalized === "no" || normalized === "false") {
        return text === "no" || text.startsWith("no");
      }
      if (normalized.includes("mobile")) {
        return text.includes("mobile") || text.includes("cell");
      }
      if (normalized.includes("+91") || normalized === "91" || normalized.includes("india")) {
        return text.includes("+91") || text.includes("india") || text === "91";
      }
      return false;
    });
    if (!match) {
      return false;
    }
    match.selected = true;
    select.value = match.value || match.text;
    dispatch(select);
    return select.value === match.value || select.selectedOptions[0] === match;
  }
  function fillRadio(doc, field, value) {
    const radios = searchableDocuments(doc).flatMap(
      (current) => Array.from(current.querySelectorAll('input[type="radio"]'))
    );
    const target = radios.find((radio) => {
      const label = (radio.closest("label")?.textContent || radio.value || "").trim().toLowerCase();
      return label === value.toLowerCase() || radio.value.toLowerCase() === value.toLowerCase();
    });
    if (!target) {
      return false;
    }
    target.checked = true;
    dispatch(target);
    return target.checked;
  }
  function visibleOptions(doc) {
    return Array.from(
      doc.querySelectorAll(
        '[role="option"], [data-automation-id="promptOption"], [data-automation-id*="promptOption"], [role="listbox"] li, .select-option'
      )
    ).filter((node) => {
      const el = node;
      if (el.hidden || el.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(el) : null;
      return !style || style.display !== "none" && style.visibility !== "hidden";
    });
  }
  function optionText(el) {
    return (el.textContent || "").replace(/\s+/g, " ").trim();
  }
  function sourceMatches(option, desired) {
    const left = option.trim().toLowerCase();
    const right = desired.trim().toLowerCase();
    if (!left || !right) {
      return false;
    }
    if (left === right || left.includes(right) || right.includes(left)) {
      return true;
    }
    const desiredIsSource = SOURCE_EQUIVALENTS.some((item) => right.includes(item) || item.includes(right));
    return desiredIsSource && SOURCE_EQUIVALENTS.some((item) => left.includes(item) || item.includes(left));
  }
  async function waitForOptions(doc, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const options = visibleOptions(doc);
      if (options.length > 0) {
        return options;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return visibleOptions(doc);
  }
  async function fillCustomDropdown(doc, el, value) {
    const control = el;
    if (control.getAttribute("aria-readonly") === "true" || control.getAttribute("role") === "combobox") {
    }
    control.click();
    let options = await waitForOptions(doc);
    const pick = (candidates2) => candidates2.find((opt) => optionText(opt).toLowerCase() === value.toLowerCase()) || candidates2.find((opt) => sourceMatches(optionText(opt), value));
    const categoryLike = (opt) => /^(company website|job board|social media|other|website|source)$/i.test(optionText(opt));
    let match = options.find((opt) => optionText(opt).toLowerCase() === value.toLowerCase()) || options.find((opt) => !categoryLike(opt) && sourceMatches(optionText(opt), value));
    if (!match) {
      const categories = options.filter((opt) => categoryLike(opt) || /website|career|company|corporate|portal/.test(optionText(opt).toLowerCase()));
      for (const category of categories) {
        category.click();
        const nested = await waitForOptions(doc, 800);
        match = nested.find((opt) => optionText(opt).toLowerCase() === "careers website") || nested.find((opt) => sourceMatches(optionText(opt), value));
        if (match) {
          break;
        }
      }
    }
    if (!match) {
      return false;
    }
    match.click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const persisted = optionText(control) || (control instanceof HTMLInputElement ? control.value : "") || control.getAttribute("aria-label") || "";
    return sourceMatches(persisted, value) || persisted.toLowerCase().includes(value.toLowerCase()) || Boolean(match);
  }
  function meaningful(value) {
    const trimmed = (value || "").trim();
    return Boolean(trimmed) && !/^(select|select\.\.\.|choose|choose\.\.\.|--|-|n\/a)$/i.test(trimmed);
  }
  async function fillField(doc, field, decision) {
    const el = findElement(doc, field);
    if (el && (isUserEditing(el) || wasManuallyEdited(field.field_id, el))) {
      return meaningful(field.current_value);
    }
    if (decision.validation_status === "clear_optional") {
      if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        return true;
      }
      if (meaningful(el.value) && field.validation_status !== "invalid" && !wasManuallyEdited(field.field_id, el)) {
        setAutomationBusy(true);
        setNativeValue(el, "");
        setAutomationBusy(false);
      }
      return !(el.value || "").trim();
    }
    if (meaningful(field.current_value) && field.validation_status !== "invalid") {
      return true;
    }
    if (decision.predicted_answer === null || decision.predicted_answer === void 0 || decision.requires_user_input || decision.abstained) {
      return false;
    }
    if (!el) {
      return false;
    }
    const value = decision.predicted_answer;
    if (field.current_value && field.current_value === value) {
      return true;
    }
    if (field.field_type === "file") {
      return Boolean(field.current_value);
    }
    setAutomationBusy(true);
    try {
      if (el instanceof HTMLSelectElement || field.field_type === "select" || field.field_type === "multiselect") {
        return fillSelect(el, value);
      }
      if (field.field_type === "radio") {
        return fillRadio(doc, field, value);
      }
      if (field.field_type === "checkbox") {
        const box = el;
        const shouldCheck = /^(yes|true|1|on)$/i.test(value);
        box.checked = shouldCheck;
        dispatch(box);
        return box.checked === shouldCheck;
      }
      if (field.field_type === "dropdown" || el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox") {
        return fillCustomDropdown(doc, el, value);
      }
      if (field.field_type === "contenteditable") {
        el.textContent = value;
        dispatch(el);
        return (el.textContent || "").includes(value.slice(0, 12));
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.readOnly || el.disabled) {
          return Boolean(el.value);
        }
        if (el.getAttribute("aria-autocomplete") === "list" || el.getAttribute("role") === "combobox") {
          return fillCustomDropdown(doc, el, value);
        }
        setNativeValue(el, value);
        return el.value === value;
      }
      return false;
    } finally {
      setAutomationBusy(false);
    }
  }
  function errorVisible(node) {
    const el = node;
    if (el.hidden || node.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const style = typeof window !== "undefined" ? window.getComputedStyle(el) : null;
    return !style || style.display !== "none" && style.visibility !== "hidden";
  }
  function collectValidationErrors(doc) {
    const nodes = Array.from(
      doc.querySelectorAll(
        '[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error, [data-automation-id="errorMessage"], [data-automation-id*="error"]'
      )
    ).filter(errorVisible);
    const messages = nodes.map((node) => (node.textContent || "").replace(/\s+/g, " ").trim()).filter((text) => text && !/^(first name|last name|email|phone)/i.test(text));
    const bodyText = (doc.body?.innerText || "").replace(/\s+/g, " ");
    for (const pattern of [/how did you hear about us\??\s+is required/i, /enter a valid format for phone number/i]) {
      const match = bodyText.match(pattern);
      if (match) {
        messages.push(match[0]);
      }
    }
    return [...new Set(messages)];
  }

  // src/scanner/formScanner.ts
  var SKIP_INPUT_TYPES = /* @__PURE__ */ new Set(["hidden", "submit", "button", "reset", "image", "password"]);
  function visible(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = html.style;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        const computed = window.getComputedStyle(html);
        if (computed.display === "none" || computed.visibility === "hidden") {
          return false;
        }
      }
      current = current.parentElement;
    }
    return true;
  }
  function textOf(el) {
    return (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  function cssEscape(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value);
    }
    return value.replace(/["\\]/g, "\\$&");
  }
  function labelledBy(doc, el) {
    const labelled = el.getAttribute("aria-labelledby");
    if (!labelled) {
      return "";
    }
    return labelled.split(/\s+/).map((id) => textOf(doc.getElementById(id))).filter(Boolean).join(" ");
  }
  function questionTextFor(doc, el) {
    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) {
      return aria.trim();
    }
    const by = labelledBy(doc, el);
    if (by) {
      return by;
    }
    const id = el.getAttribute("id");
    if (id) {
      const label = doc.querySelector(`label[for="${cssEscape(id)}"]`);
      if (textOf(label)) {
        return textOf(label);
      }
    }
    const wrapping = el.closest("label");
    if (wrapping && textOf(wrapping)) {
      return textOf(wrapping);
    }
    const placeholder = el.getAttribute("placeholder");
    if (placeholder?.trim()) {
      return placeholder.trim();
    }
    const name = el.getAttribute("name") || el.getAttribute("id") || "";
    const nearby = el.closest("div,fieldset,li,section,p");
    if (nearby) {
      const legend = nearby.querySelector("legend, label, .label, [data-label]");
      if (textOf(legend)) {
        return textOf(legend);
      }
    }
    return name.replace(/[_-]+/g, " ").trim();
  }
  function sectionContextFor(el) {
    const section = el.closest("section, fieldset, [data-section], form, article");
    if (!section) {
      return "";
    }
    const heading = section.querySelector("h1,h2,h3,h4,legend,[data-section-title]");
    return textOf(heading).slice(0, 120);
  }
  function fieldTypeOf(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea") {
      return "textarea";
    }
    if (tag === "select") {
      return el.multiple ? "multiselect" : "select";
    }
    if (el.isContentEditable) {
      return "contenteditable";
    }
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox" || role === "listbox") {
      return "dropdown";
    }
    if (role === "radio") {
      return "radio";
    }
    if (role === "checkbox") {
      return "checkbox";
    }
    const type = (el.type || "text").toLowerCase();
    if (type === "email") return "email";
    if (type === "tel") return "tel";
    if (type === "number") return "number";
    if (type === "date") return "date";
    if (type === "month") return "month";
    if (type === "file") return "file";
    if (type === "radio") return "radio";
    if (type === "checkbox") return "checkbox";
    if (tag === "input" || tag === "textarea") return "text";
    return "unknown";
  }
  function optionsFor(doc, el, type) {
    if (type === "select" || type === "multiselect") {
      return Array.from(el.options).map((opt) => opt.text.trim()).filter((text) => text && !/^select/i.test(text));
    }
    if (type === "radio") {
      const name = el.getAttribute("name");
      if (!name) {
        return [];
      }
      return Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape(name)}"]`)).map(
        (radio) => questionTextFor(doc, radio) || radio.value
      );
    }
    const listId = el.getAttribute("aria-controls") || el.getAttribute("list");
    if (listId) {
      const list = doc.getElementById(listId);
      if (list) {
        return Array.from(list.querySelectorAll('[role="option"], option, li')).map((opt) => textOf(opt)).filter(Boolean);
      }
    }
    return [];
  }
  function currentValue(el, type) {
    if (type === "checkbox" || type === "radio") {
      return el.checked ? el.value || "yes" : "";
    }
    if (type === "select" || type === "multiselect") {
      return el.value;
    }
    if (type === "contenteditable") {
      return textOf(el);
    }
    return (el.value || "").trim();
  }
  function requiredOf(el) {
    return el.hasAttribute("required") || el.getAttribute("aria-required") === "true" || /\*/.test(questionTextFor(el.ownerDocument, el));
  }
  function collectDocuments(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child && visible(frame)) {
          documents.push(...collectDocuments(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function collectRoots(doc) {
    const roots = [];
    for (const current of collectDocuments(doc)) {
      roots.push(current);
      for (const node of Array.from(current.querySelectorAll("*"))) {
        if (node.shadowRoot) {
          roots.push(node.shadowRoot);
        }
      }
    }
    return roots;
  }
  function queryAll(root, selector) {
    return Array.from(root.querySelectorAll(selector));
  }
  function scanDocument(doc) {
    const fields = [];
    const seen = /* @__PURE__ */ new Set();
    const roots = collectRoots(doc);
    for (const root of roots) {
      const candidates2 = [
        ...queryAll(root, "input, textarea, select"),
        ...queryAll(root, '[role="combobox"], [role="listbox"], [contenteditable="true"]')
      ];
      for (const el of candidates2) {
        if (seen.has(el)) {
          continue;
        }
        seen.add(el);
        const type = fieldTypeOf(el);
        if (el.tagName.toLowerCase() === "input" && SKIP_INPUT_TYPES.has((el.type || "").toLowerCase())) {
          continue;
        }
        const owner = el.ownerDocument || doc;
        if (type === "radio") {
          const name = el.getAttribute("name") || questionTextFor(owner, el);
          if (fields.some((field) => field.field_type === "radio" && field.question_text === (el.closest("fieldset,div")?.querySelector("legend,label")?.textContent || name))) {
          }
        }
        const question = questionTextFor(owner, el);
        const id = el.getAttribute("id") || el.getAttribute("name") || el.getAttribute("data-automation-id") || `field_${fields.length + 1}`;
        fields.push({
          field_id: id,
          question_text: question || id,
          field_type: type,
          available_options: optionsFor(owner, el, type),
          required: requiredOf(el),
          current_value: currentValue(el, type),
          section_context: sectionContextFor(el),
          visibility: visible(el),
          enabled: !el.disabled && el.getAttribute("aria-disabled") !== "true",
          validation_status: el.getAttribute("aria-invalid") === "true" || Boolean(el.closest('[data-automation-id*="error"], .error, .field-error')) ? "invalid" : "unknown",
          selector: el.getAttribute("id") ? `#${el.getAttribute("id")}` : ""
        });
      }
    }
    const radioNames = /* @__PURE__ */ new Set();
    return fields.filter((field) => {
      if (field.field_type !== "radio") {
        return field.visibility && field.enabled;
      }
      const key = field.question_text + field.section_context;
      if (radioNames.has(key)) {
        return false;
      }
      radioNames.add(key);
      return field.visibility && field.enabled;
    });
  }
  function extractJobText(doc) {
    const title = textOf(doc.querySelector("h1")) || textOf(doc.querySelector("[data-job-title]")) || doc.title;
    const company = textOf(doc.querySelector("[data-company]")) || textOf(doc.querySelector(".company")) || "";
    const description = textOf(doc.querySelector("[data-job-description], #job-description, .job-description, article")) || textOf(doc.body).slice(0, 8e3);
    return { company, title, text: description };
  }
  function detectCaptchaOrMfa(doc) {
    const text = textOf(doc.body).toLowerCase();
    if (doc.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, #captcha')) {
      return "CAPTCHA challenge detected.";
    }
    if (/\bcaptcha\b/.test(text) && doc.querySelector('input[name*="captcha" i]')) {
      return "CAPTCHA challenge detected.";
    }
    if (/\b(mfa|multi-factor|one-time password|verification code)\b/.test(text) && doc.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i]')) {
      return "MFA challenge detected.";
    }
    return null;
  }
  function detectLoginWall(doc) {
    const password = doc.querySelector('input[type="password"]');
    const loginText = /sign in|log in|login/i.test(textOf(doc.body).slice(0, 1500));
    return Boolean(password && loginText);
  }

  // src/automation/formDetector.ts
  var APPLICATION_HINTS = /my information|personal (details|information)|contact information|application questions|work experience|voluntary disclosure|review( your)? application|job application|candidate home|apply for this job/i;
  var PLACEHOLDER_VALUES = /^(select|select\.\.\.|choose|choose\.\.\.|--|-|n\/a)$/i;
  function visibleHeading(doc) {
    const headings = Array.from(doc.querySelectorAll('h1,h2,h3,[data-automation-id="progressBarActiveStep"],[aria-current="step"]'));
    for (const heading of headings) {
      const html = heading;
      if (html.hidden || html.getAttribute("aria-hidden") === "true") {
        continue;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        continue;
      }
      const text = (heading.textContent || "").replace(/\s+/g, " ").trim();
      if (text) {
        return text.slice(0, 120);
      }
    }
    return "";
  }
  function hasMeaningfulValue(value) {
    const trimmed = (value || "").trim();
    return Boolean(trimmed) && !PLACEHOLDER_VALUES.test(trimmed);
  }
  function detectApplicationForm(doc, url = "") {
    if (detectLoginWall(doc)) {
      return {
        detected: false,
        stage: "login",
        fieldCount: 0,
        reason: "Waiting for manual login."
      };
    }
    const fields = scanDocument(doc);
    const answerable = fields.filter((field) => field.field_type !== "file");
    const fileFields = fields.filter((field) => field.field_type === "file");
    const pageUrl = url || doc.location?.href || "";
    const platform = detectPlatformInDocument(doc, pageUrl);
    const text = `${visibleHeading(doc)} ${(doc.body?.innerText || "").slice(0, 5e3)}`;
    const hinted = APPLICATION_HINTS.test(text) || platform.isApplicationPage;
    const stage = visibleHeading(doc) || (platform.isApplicationPage ? "application" : "unknown");
    if (answerable.length === 0 && fileFields.length > 0) {
      return {
        detected: false,
        stage: "cv_upload",
        fieldCount: 0,
        reason: "Resume upload is handled by the employer portal. Waiting for the application form."
      };
    }
    if (platform.isApplicationPage || hinted && answerable.length >= 1 || answerable.length >= 3) {
      return {
        detected: true,
        stage,
        fieldCount: answerable.length,
        reason: platform.isApplicationPage ? platform.reason : "Application form fields were detected on this page."
      };
    }
    return {
      detected: false,
      stage,
      fieldCount: answerable.length,
      reason: "No application form is currently visible."
    };
  }

  // src/automation/navigator.ts
  var NEXT_PATTERNS = [/^(next|continue|save and continue|save & continue|review|next step)$/i];
  var SUBMIT_PATTERNS = [
    /submit application/i,
    /final submit/i,
    /^submit$/i,
    /complete application/i,
    /^apply$/i,
    /send application/i
  ];
  var BLOCKED_PATTERNS = [/create account/i, /sign up/i, /register/i, /pay/i, /payment/i];
  function buttonText(el) {
    return (el.innerText || el.textContent || el.getAttribute("aria-label") || el.getAttribute("value") || "").replace(/\s+/g, " ").trim();
  }
  function isInteractable(el) {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (el.disabled || el.getAttribute("aria-disabled") === "true") {
      return false;
    }
    let current = el;
    while (current) {
      if (current.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = current.style;
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        const computed = window.getComputedStyle(current);
        if (computed.display === "none" || computed.visibility === "hidden") {
          return false;
        }
      }
      current = current.parentElement;
    }
    return true;
  }
  function searchableDocuments2(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child) {
          documents.push(...searchableDocuments2(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function candidates(doc) {
    return searchableDocuments2(doc).flatMap(
      (current) => Array.from(
        current.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], [role="button"]')
      ).filter((el) => isInteractable(el))
    );
  }
  function findNextControl(doc) {
    for (const el of candidates(doc)) {
      const text = buttonText(el);
      if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
        return el;
      }
    }
    return null;
  }
  function findSubmitControl(doc) {
    for (const el of candidates(doc)) {
      const text = buttonText(el);
      if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (SUBMIT_PATTERNS.some((pattern) => pattern.test(text))) {
        return el;
      }
    }
    return null;
  }
  function clickControl(el) {
    el.click();
  }
  function detectConfirmation(doc) {
    const confirm = doc.querySelector("#confirm, [data-confirmation], .confirmation, .application-confirmation");
    if (confirm instanceof HTMLElement) {
      const hidden = confirm.hidden || confirm.getAttribute("aria-hidden") === "true" || typeof window !== "undefined" && window.getComputedStyle(confirm).display === "none";
      if (hidden) {
      } else if ((confirm.innerText || "").trim()) {
        const visibleText = (confirm.innerText || "").replace(/\s+/g, " ");
        const ref = visibleText.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
        return { confirmed: true, evidence: ref ? `${visibleText.slice(0, 80)} ${ref[1]}` : visibleText.slice(0, 120) };
      }
    }
    const text = (doc.body?.innerText || "").replace(/\s+/g, " ");
    const patterns = [
      /application (has been )?submitted/i,
      /thank you for applying/i,
      /we have received your application/i,
      /application received/i,
      /successfully submitted/i,
      /your application is complete/i
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const ref = text.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
        return { confirmed: true, evidence: ref ? `${match[0]} ${ref[1]}` : match[0] };
      }
    }
    return { confirmed: false, evidence: "" };
  }

  // src/shared/automationTypes.ts
  var DEFAULT_AUTOMATION_STATUS = {
    state: "IDLE",
    backendConnected: false,
    modelAvailable: false,
    company: "",
    jobTitle: "",
    detectedFields: 0,
    completedFields: 0,
    currentAction: "Idle",
    progress: 0,
    paused: false,
    lastError: ""
  };

  // src/shared/backend.ts
  var BACKEND_BASE = "http://127.0.0.1:8765";
  var TOKEN_STORAGE_KEY = "katomation_backend_token";
  var AUTOMATION_PREFS_KEY = "katomation_automation_prefs";
  var AUTHORIZED_ORIGINS_KEY = "katomation_authorized_origins";
  var DEFAULT_AUTOMATION_PREFS = {
    automaticApplication: true,
    automaticSubmission: false
  };
  function isExtensionContext() {
    return typeof location !== "undefined" && location.protocol === "chrome-extension:";
  }
  function createRequestId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
  function logStage(stage, details) {
    console.info("[katomation]", { stage, ...details });
  }
  async function ensurePaired() {
    const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
    const existing = stored[TOKEN_STORAGE_KEY];
    if (typeof existing === "string" && existing.trim()) {
      return existing.trim();
    }
    if (isExtensionContext()) {
      return pairWithBackend();
    }
    const response = await chrome.runtime.sendMessage({ type: "ENSURE_PAIRED" });
    if (response && "token" in response && response.ok && response.token) {
      return response.token;
    }
    throw new Error(response && "error" in response ? response.error : "Unable to pair with the local KAtomation backend.");
  }
  async function getBackendToken() {
    return ensurePaired();
  }
  async function pairWithBackend() {
    if (!isExtensionContext()) {
      throw new Error("Pairing must run in the extension service worker.");
    }
    const requestId = createRequestId();
    logStage("pair_start", { requestId, context: "extension" });
    const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    logStage("pair_finish", { requestId, status: response.status });
    if (!response.ok) {
      throw new Error("Unable to pair with the local KAtomation backend.");
    }
    const payload = await response.json();
    if (!payload.token) {
      throw new Error("Backend pairing response did not include a token.");
    }
    await chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: payload.token });
    return payload.token;
  }
  function headersToRecord(headers) {
    const record = {};
    headers.forEach((value, key) => {
      if (key.toLowerCase() !== "authorization") {
        record[key] = value;
      }
    });
    return record;
  }
  async function proxyBackendFetch(path, init = {}) {
    const requestId = createRequestId();
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("content_proxy_start", {
      requestId,
      path,
      method,
      context: "content_script",
      pageOrigin: typeof location !== "undefined" ? location.origin : ""
    });
    const proxyMessage = {
      type: "BACKEND_REQUEST",
      requestId,
      path,
      method,
      headers: headersToRecord(headers)
    };
    if (typeof init.body === "string") {
      proxyMessage.body = init.body;
    }
    const proxied = await chrome.runtime.sendMessage(proxyMessage);
    if (!proxied) {
      logStage("content_proxy_finish", { requestId, path, status: 0, error: "No background response" });
      throw new Error("Application API proxy returned no response.");
    }
    logStage("content_proxy_finish", {
      requestId,
      path,
      status: proxied.status,
      error: proxied.error || ""
    });
    if (proxied.error && proxied.status === 0) {
      throw new Error(proxied.error);
    }
    return new Response(proxied.body, {
      status: proxied.status || 502,
      headers: { "Content-Type": "application/json" }
    });
  }
  async function backendFetch(path, init = {}) {
    if (!isExtensionContext()) {
      return proxyBackendFetch(path, init);
    }
    const requestId = createRequestId();
    const token = await getBackendToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("extension_fetch_start", {
      requestId,
      path,
      method: (init.method || "GET").toUpperCase(),
      context: "extension"
    });
    let response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    if (response.status === 401) {
      await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
      const refreshed = await pairWithBackend();
      headers.set("Authorization", `Bearer ${refreshed}`);
      response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    }
    logStage("extension_fetch_finish", { requestId, path, status: response.status });
    return response;
  }
  async function backendJson(path, init = {}) {
    const response = await backendFetch(path, init);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Application API ${path} failed: ${response.status} ${detail}`);
    }
    return await response.json();
  }
  async function getAutomationPrefs() {
    const stored = await chrome.storage.local.get(AUTOMATION_PREFS_KEY);
    const raw = stored[AUTOMATION_PREFS_KEY];
    let backendApplication = DEFAULT_AUTOMATION_PREFS.automaticApplication;
    let backendSubmission = DEFAULT_AUTOMATION_PREFS.automaticSubmission;
    try {
      const status2 = await backendJson("/v1/status");
      if (typeof status2.automatic_application === "boolean") {
        backendApplication = status2.automatic_application;
      }
      if (typeof status2.automatic_submission === "boolean") {
        backendSubmission = status2.automatic_submission;
      }
    } catch {
    }
    return {
      automaticApplication: raw?.automaticApplication ?? backendApplication,
      automaticSubmission: raw?.automaticSubmission ?? backendSubmission
    };
  }
  function isLoopbackOrigin(origin) {
    try {
      const parsed = new URL(origin);
      return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    } catch {
      return false;
    }
  }
  function isKnownApplicationHost(origin) {
    try {
      const host = new URL(origin).hostname.toLowerCase();
      return host.endsWith("myworkdayjobs.com") || host.endsWith("myworkday.com") || host.endsWith("greenhouse.io") || host.endsWith("lever.co") || host.endsWith("ashbyhq.com") || host.endsWith("smartrecruiters.com") || host.endsWith("icims.com") || host.endsWith("taleo.net") || host.endsWith("successfactors.com");
    } catch {
      return false;
    }
  }
  async function getAuthorizedOrigins() {
    const stored = await chrome.storage.local.get(AUTHORIZED_ORIGINS_KEY);
    const raw = stored[AUTHORIZED_ORIGINS_KEY];
    return Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : [];
  }
  async function authorizeOrigin(origin) {
    const current = await getAuthorizedOrigins();
    if (!current.includes(origin)) {
      await chrome.storage.local.set({ [AUTHORIZED_ORIGINS_KEY]: [...current, origin] });
    }
  }
  async function isOriginAuthorized(origin) {
    if (isLoopbackOrigin(origin) || isKnownApplicationHost(origin)) {
      return true;
    }
    const authorized = await getAuthorizedOrigins();
    return authorized.includes(origin);
  }

  // src/automation/controller.ts
  var MAX_LOOPS = 12;
  var MAX_PAGES = 10;
  var MAX_NAV_RETRIES = 2;
  var WATCH_DEBOUNCE_MS = 800;
  var status = { ...DEFAULT_AUTOMATION_STATUS };
  var paused = false;
  var stopped = false;
  var running = false;
  var completed = false;
  var suppressAutoStart = false;
  var sessionGeneration = 0;
  var navRetries = 0;
  var watchTimer;
  var session = {
    sessionId: `sess_${Date.now()}`,
    cvId: "",
    submitted: false,
    loops: 0,
    pages: 0,
    lastSignature: ""
  };
  function setStatus(patch) {
    status = { ...status, ...patch };
    try {
      void chrome.runtime.sendMessage({ type: "AUTOMATION_STATUS", status });
    } catch {
    }
  }
  function getAutomationStatus() {
    return status;
  }
  function pauseAutomation() {
    paused = true;
    sessionGeneration += 1;
    setStatus({ state: "PAUSED", paused: true, currentAction: "Paused" });
  }
  function resumeAutomation() {
    paused = false;
    stopped = false;
    suppressAutoStart = false;
    setStatus({ paused: false, currentAction: "Resumed" });
    if (!running) {
      void startAutomation({ manual: true });
    }
  }
  function stopAutomation() {
    stopped = true;
    paused = false;
    running = false;
    suppressAutoStart = true;
    sessionGeneration += 1;
    setStatus({ state: "IDLE", currentAction: "Stopped", paused: false });
  }
  function sessionCancelled(generation) {
    return stopped || paused || generation !== sessionGeneration;
  }
  async function persist(state) {
    try {
      await backendJson("/v1/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: session.sessionId,
          origin: location.origin,
          state,
          payload: session
        })
      });
    } catch {
    }
  }
  async function waitIfPaused() {
    while (paused && !stopped) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  async function waitForFieldChange(previous, timeoutMs = 4e3) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const next = signature(scanDocument(document).filter((field) => field.field_type !== "file"));
      if (next !== previous) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  function signature(fields) {
    return fields.map((field) => `${field.field_id}:${field.current_value}:${field.validation_status}`).join("|");
  }
  function answerableFields() {
    return scanDocument(document).filter((field) => field.field_type !== "file");
  }
  async function resolveFields(fields, job) {
    const payload = await backendJson("/v1/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: fields.map((field) => ({
          field_id: field.field_id,
          question_text: field.question_text,
          field_type: field.field_type,
          available_options: field.available_options,
          required: field.required,
          current_value: field.current_value,
          section_context: field.section_context,
          visibility: field.visibility,
          enabled: field.enabled,
          validation_status: field.validation_status
        })),
        job_text: job.text,
        company_name: job.company,
        job_title: job.title,
        cv_id: session.cvId
      })
    });
    return payload.decisions;
  }
  async function recordHistory(statusValue, confirmation = "", errors = "") {
    const job = extractJobText(document);
    try {
      await backendJson("/v1/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: job.company,
          job_title: job.title,
          id: session.sessionId,
          job_url: location.href,
          platform: location.hostname,
          cv_identifier: session.cvId,
          status: statusValue,
          confirmation,
          errors
        })
      });
    } catch {
    }
  }
  async function startAutomation(options = {}) {
    if (running) {
      return;
    }
    if (options.manual) {
      stopped = false;
      paused = false;
      completed = false;
      suppressAutoStart = false;
      await authorizeOrigin(location.origin);
    }
    await runAutomationLoop({ manual: Boolean(options.manual) });
  }
  async function runAutomationLoop(options = {}) {
    if (running || completed) {
      return;
    }
    if (!options.manual && (stopped || paused || suppressAutoStart)) {
      return;
    }
    running = true;
    const generation = sessionGeneration;
    const prefs = await getAutomationPrefs();
    if (!options.manual && !prefs.automaticApplication) {
      setStatus({ state: "IDLE", currentAction: "Automatic application is disabled" });
      running = false;
      return;
    }
    if (!options.manual && !await isOriginAuthorized(location.origin)) {
      setStatus({
        state: "IDLE",
        currentAction: "Authorize this application with Start / Resume Application"
      });
      running = false;
      return;
    }
    try {
      await ensurePaired();
      const backend = await backendJson("/v1/status");
      setStatus({ backendConnected: true, modelAvailable: backend.model_available });
    } catch (error) {
      setStatus({
        state: "FAILED",
        backendConnected: false,
        lastError: error instanceof Error ? error.message : "Application API unavailable",
        currentAction: "Application API unavailable"
      });
      running = false;
      return;
    }
    const blocked = detectCaptchaOrMfa(document);
    if (blocked) {
      setStatus({ state: "PAUSED", currentAction: blocked, lastError: blocked, paused: true });
      await recordHistory("PAUSED", "", blocked);
      running = false;
      return;
    }
    if (detectLoginWall(document)) {
      setStatus({ state: "WAITING_FOR_LOGIN", currentAction: "Waiting for manual login" });
      running = false;
      return;
    }
    const form = detectApplicationForm(document, location.href);
    if (!form.detected) {
      setStatus({
        state: form.stage === "cv_upload" ? "IDLE" : "IDLE",
        currentAction: form.reason
      });
      running = false;
      return;
    }
    const duplicate = await backendJson("/v1/history/duplicate-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_url: location.href, company_name: extractJobText(document).company, job_title: extractJobText(document).title })
    }).catch(() => ({ duplicate: null }));
    if (duplicate.duplicate) {
      setStatus({ state: "PAUSED", currentAction: "Possible duplicate application", paused: true });
      running = false;
      return;
    }
    await recordHistory("IN_PROGRESS");
    for (let page = 0; page < MAX_PAGES && !stopped; page += 1) {
      session.pages = page;
      await waitIfPaused();
      if (sessionCancelled(generation) && stopped) {
        running = false;
        return;
      }
      if (paused) {
        running = false;
        return;
      }
      const job = extractJobText(document);
      const stage = detectApplicationForm(document, location.href);
      setStatus({
        state: "ANALYZING_JOB",
        company: job.company,
        jobTitle: job.title,
        currentAction: `Analyzing ${stage.stage || "application form"}`
      });
      await persist("ANALYZING_JOB");
      let completedFields = 0;
      for (let loop = 0; loop < MAX_LOOPS && !stopped; loop += 1) {
        session.loops = loop;
        await waitIfPaused();
        if (stopped || paused || generation !== sessionGeneration) {
          running = false;
          return;
        }
        setStatus({ state: "SCANNING_FIELDS", currentAction: "Scanning application fields" });
        const fields = answerableFields();
        setStatus({ detectedFields: fields.length, progress: Math.min(90, 10 + page * 10 + loop * 5) });
        await persist("SCANNING_FIELDS");
        const sig = signature(fields);
        if (sig && sig === session.lastSignature && loop > 0) {
          break;
        }
        session.lastSignature = sig;
        setStatus({ state: "RESOLVING_ANSWERS", currentAction: "Resolving unanswered questions" });
        const decisions = await resolveFields(fields, job);
        const unresolvedRequired = decisions.filter((item) => {
          const field = fields.find((candidate) => candidate.field_id === item.field_id);
          return item.requires_user_input && !(field && hasMeaningfulValue(field.current_value));
        });
        setStatus({ state: "FILLING_FIELDS", currentAction: "Filling unanswered fields" });
        completedFields = 0;
        for (const field of fields) {
          if (stopped || paused || generation !== sessionGeneration) {
            running = false;
            return;
          }
          const decision = decisions.find((item) => item.field_id === field.field_id);
          if (decision?.validation_status !== "clear_optional" && hasMeaningfulValue(field.current_value) && field.validation_status !== "invalid") {
            completedFields += 1;
            continue;
          }
          if (!decision) {
            continue;
          }
          const filled = await fillField(document, field, decision);
          if (filled) {
            completedFields += 1;
          }
        }
        setStatus({ completedFields, state: "VALIDATING_FIELDS", currentAction: "Validating fields" });
        const errors = collectValidationErrors(document);
        const rescanned = answerableFields();
        const emptyRequired = rescanned.filter((field) => field.required && !hasMeaningfulValue(field.current_value));
        if (errors.length === 0 && unresolvedRequired.length === 0 && emptyRequired.length === 0) {
          navRetries = 0;
          break;
        }
        if (errors.length > 0 && loop >= 2) {
          setStatus({
            state: "PAUSED",
            paused: true,
            currentAction: "Validation errors remain unresolved",
            lastError: errors.join("; ")
          });
          await recordHistory("PAUSED", "", errors.join("; "));
          running = false;
          return;
        }
        if (unresolvedRequired.length > 0 && loop >= 1) {
          setStatus({
            state: "PAUSED",
            paused: true,
            currentAction: "Required question needs a verified answer",
            lastError: unresolvedRequired.map((item) => item.field_id).join(", ")
          });
          await recordHistory("PAUSED", "", "Unresolved required questions");
          running = false;
          return;
        }
        setStatus({ state: "RESOLVING_ERRORS", currentAction: "Resolving validation errors" });
      }
      const confirmation = detectConfirmation(document);
      if (confirmation.confirmed) {
        completed = true;
        setStatus({ state: "COMPLETED", currentAction: "Submission confirmed", progress: 100 });
        await recordHistory("SUBMITTED", confirmation.evidence);
        running = false;
        return;
      }
      const submit = findSubmitControl(document);
      const next = findNextControl(document);
      if (submit && !next) {
        setStatus({ state: "REVIEWING", currentAction: "Reviewing application" });
        if (!prefs.automaticSubmission) {
          setStatus({ state: "READY_TO_SUBMIT", currentAction: "Ready to submit; automatic submission is off" });
          running = false;
          return;
        }
        if (session.submitted) {
          setStatus({ state: "FAILED", currentAction: "Submission already attempted", lastError: "Duplicate submit prevented" });
          await recordHistory("UNCONFIRMED", "", "Duplicate submit prevented");
          running = false;
          return;
        }
        setStatus({ state: "SUBMITTING", currentAction: "Submitting application" });
        session.submitted = true;
        clickControl(submit);
        await persist("SUBMITTING");
        await new Promise((resolve) => setTimeout(resolve, 800));
        setStatus({ state: "CONFIRMING", currentAction: "Verifying confirmation" });
        const after = detectConfirmation(document);
        if (after.confirmed) {
          completed = true;
          setStatus({ state: "COMPLETED", currentAction: "Submission confirmed", progress: 100 });
          await recordHistory("SUBMITTED", after.evidence);
        } else {
          setStatus({ state: "FAILED", currentAction: "Submission unconfirmed", lastError: "UNCONFIRMED" });
          await recordHistory("UNCONFIRMED", "", "Confirmation not detected");
        }
        running = false;
        return;
      }
      if (next) {
        const pendingRequired = answerableFields().filter(
          (field) => field.required && !hasMeaningfulValue(field.current_value)
        );
        const errors = collectValidationErrors(document);
        if (pendingRequired.length > 0 || errors.length > 0) {
          navRetries += 1;
          if (navRetries > MAX_NAV_RETRIES) {
            setStatus({
              state: "PAUSED",
              paused: true,
              currentAction: "Stopped navigation until required fields are valid",
              lastError: [...pendingRequired.map((field) => field.question_text), ...errors].join(", ")
            });
            running = false;
            return;
          }
          setStatus({
            state: "RESOLVING_ERRORS",
            currentAction: "Resolving validation errors before navigation",
            lastError: errors.join("; ")
          });
          continue;
        }
        if (stopped || paused || generation !== sessionGeneration) {
          running = false;
          return;
        }
        setStatus({ state: "NAVIGATING", currentAction: "Navigating to next page" });
        const beforeNav = signature(answerableFields());
        clickControl(next);
        await persist("NAVIGATING");
        await waitForFieldChange(beforeNav);
        session.lastSignature = "";
        continue;
      }
      setStatus({ state: "PAUSED", paused: true, currentAction: "No next or submit control found" });
      running = false;
      return;
    }
    setStatus({ state: "FAILED", currentAction: "Exceeded page or loop limits", lastError: "Loop detection" });
    await recordHistory("FAILED", "", "Loop detection");
    running = false;
  }
  async function maybeAutoStart() {
    if (running || stopped || completed || paused || suppressAutoStart || isAutomationBusy()) {
      return;
    }
    const prefs = await getAutomationPrefs().catch(() => null);
    if (!prefs?.automaticApplication) {
      return;
    }
    if (!await isOriginAuthorized(location.origin)) {
      setStatus({
        state: "IDLE",
        currentAction: "Authorize this application with Start / Resume Application"
      });
      return;
    }
    if (detectLoginWall(document)) {
      setStatus({ state: "WAITING_FOR_LOGIN", currentAction: "Waiting for manual login" });
      return;
    }
    if (detectCaptchaOrMfa(document)) {
      await runAutomationLoop();
      return;
    }
    const form = detectApplicationForm(document, location.href);
    if (!form.detected) {
      setStatus({ state: "IDLE", currentAction: form.reason });
      return;
    }
    await runAutomationLoop();
  }
  function watchApplicationForm() {
    installUserControlGuards(document);
    const schedule = () => {
      if (watchTimer !== void 0) {
        window.clearTimeout(watchTimer);
      }
      watchTimer = window.setTimeout(() => {
        watchTimer = void 0;
        void maybeAutoStart();
      }, WATCH_DEBOUNCE_MS);
    };
    schedule();
    window.addEventListener("popstate", schedule);
    window.addEventListener("hashchange", schedule);
    const root = document.documentElement ?? document.body;
    if (root) {
      const observer = new MutationObserver(() => {
        schedule();
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true });
    }
  }

  // src/content/content.ts
  var SPA_DEBOUNCE_MS = 300;
  var lastReportedSignature = "";
  var debounceTimer;
  function getDetectionSignature(result) {
    return [
      result.platformId,
      String(result.isSupported),
      String(result.isApplicationPage),
      result.pageType,
      result.url,
      result.reason
    ].join("|");
  }
  function runDetection() {
    return detectPlatformInDocument(document, window.location.href);
  }
  function reportDetectionIfChanged() {
    const detection = runDetection();
    const signature2 = getDetectionSignature(detection);
    if (signature2 === lastReportedSignature) {
      return;
    }
    lastReportedSignature = signature2;
    try {
      void chrome.runtime.sendMessage({
        type: "PLATFORM_DETECTION_REPORT",
        detection
      }).catch(() => {
      });
    } catch {
    }
  }
  function scheduleDetectionCheck() {
    if (debounceTimer !== void 0) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = void 0;
      reportDetectionIfChanged();
    }, SPA_DEBOUNCE_MS);
  }
  function initContentDetection() {
    reportDetectionIfChanged();
    window.addEventListener("popstate", scheduleDetectionCheck);
    window.addEventListener("hashchange", scheduleDetectionCheck);
    const root = document.documentElement ?? document.body;
    if (root) {
      const observer = new MutationObserver(() => {
        scheduleDetectionCheck();
      });
      observer.observe(root, { childList: true, subtree: true });
    }
  }
  chrome.runtime.onMessage.addListener(
    (message, _sender, sendResponse) => {
      if (message.type === "DETECT_PLATFORM") {
        const detection = runDetection();
        lastReportedSignature = getDetectionSignature(detection);
        sendResponse({ ok: true, detection });
        return false;
      }
      if (message.type === "EXECUTE_FIRST_NAME_AUTOFILL") {
        const result = autofillWorkdayFirstName(
          document,
          window.location.href,
          message.firstName
        );
        sendResponse({ ok: true, result });
        return false;
      }
      if (message.type === "EXECUTE_WORKDAY_FIELDS_AUTOFILL") {
        const batch = autofillWorkdayFields(
          document,
          window.location.href,
          message.values
        );
        sendResponse({ ok: true, batch });
        return false;
      }
      if (message.type === "GET_AUTOMATION_STATUS") {
        sendResponse({ ok: true, automation: getAutomationStatus() });
        return false;
      }
      if (message.type === "PAUSE_AUTOMATION") {
        pauseAutomation();
        sendResponse({ ok: true, automation: getAutomationStatus() });
        return false;
      }
      if (message.type === "STOP_AUTOMATION") {
        stopAutomation();
        sendResponse({ ok: true, automation: getAutomationStatus() });
        return false;
      }
      if (message.type === "START_AUTOMATION" || message.type === "RESUME_AUTOMATION") {
        if (message.type === "RESUME_AUTOMATION") {
          resumeAutomation();
        } else {
          void startAutomation({ manual: true });
        }
        sendResponse({ ok: true, automation: getAutomationStatus() });
        return false;
      }
      return false;
    }
  );
  initContentDetection();
  watchApplicationForm();
})();
