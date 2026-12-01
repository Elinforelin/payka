import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ShieldCheck, Truck, Package, CreditCard, CheckCircle2, Search as SearchIcon, MapPin, Loader2, MessageCircle, Instagram } from "lucide-react";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useTranslation } from "react-i18next";
import { useState, useEffect, useRef } from "react";

import { getCartItemKey, getCartItemVariants, useCart } from "@/lib/cart-context";
import { resolveProductImageUrl } from "@/lib/product-images.ts";
import { submitOrder } from "@/lib/submit-order";
import { CONTACT_INFO } from "@/lib/contact";
import { formatDisplayOrderNumber } from "@/lib/order-utils";

const TOP_CITY_NAMES = ["Київ", "Львів", "Одеса", "Харків", "Дніпро"] as const;

interface NovaPoshtaCity {
  Ref: string;
  Description: string;
  AreaDescription: string;
}

interface NovaPoshtaWarehouse {
  Ref: string;
  Description: string;
}

async function callNovaPoshta<T>(
  calledMethod: string,
  methodProperties: Record<string, string>,
): Promise<T[]> {
  const response = await fetch("https://api.novaposhta.ua/v2.0/json/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      modelName: "Address",
      calledMethod,
      methodProperties,
      apiKey: "",
    }),
  });
  const data = await response.json();
  return data.success ? data.data : [];
}

export const Route = createFileRoute("/checkout")({ component: CheckoutPage });

type Step = 'shipping' | 'summary' | 'success';

interface ShippingMethod {
  id: string;
  name: string;
  time: string;
}

function CheckoutPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { items, totalPrice, clearCart } = useCart();
  const activeItems = items.filter(item => !item.savedForLater);

  const [step, setStep] = useState<Step>('shipping');
  const [formData, setFormData] = useState({
    fullName: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    cityRef: "",
    department: "",
    departmentRef: "",
    comment: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [selectedMethod, setSelectedMethod] = useState<string>('nova_poshta');
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  const [citySearch, setCitySearch] = useState("");
  const [topCities, setTopCities] = useState<NovaPoshtaCity[]>([]);
  const [cities, setCities] = useState<NovaPoshtaCity[]>([]);
  const [showCitySuggestions, setShowCitySuggestions] = useState(false);
  const [isCitiesLoading, setIsCitiesLoading] = useState(false);

  const [departments, setDepartments] = useState<NovaPoshtaWarehouse[]>([]);
  const [departmentSearch, setDepartmentSearch] = useState("");
  const [showDepartmentSuggestions, setShowDepartmentSuggestions] = useState(false);
  const [isDepartmentsLoading, setIsDepartmentsLoading] = useState(false);

  const citySearchRef = useRef<HTMLDivElement>(null);
  const departmentSearchRef = useRef<HTMLDivElement>(null);
  const shippingFormRef = useRef<HTMLFormElement>(null);

  const syncContactFieldsFromDom = (
    data: typeof formData = formData,
  ): typeof formData => {
    const form = shippingFormRef.current;
    if (!form) return data;

    const getValue = (name: string, fallback: string) => {
      const field = form.elements.namedItem(name) as HTMLInputElement | null;
      return field?.value ?? fallback;
    };

    return {
      ...data,
      fullName: getValue("fullName", data.fullName),
      phone: getValue("phone", data.phone),
      email: getValue("email", data.email),
    };
  };

  const isValidPhone = (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    // UA: 0XXXXXXXXX or 380XXXXXXXXX; also allow +XX international (10–13 digits)
    return (
      (digits.length === 10 && digits.startsWith("0")) ||
      (digits.length === 12 && digits.startsWith("380")) ||
      (digits.length >= 10 && digits.length <= 13)
    );
  };

  const clearFieldError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const updateContactField = (
    field: "fullName" | "phone" | "email",
    value: string,
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (field === "fullName" && value.trim()) clearFieldError("fullName");
    if (field === "phone" && isValidPhone(value)) clearFieldError("phone");
    if (field === "email") {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (emailRegex.test(value.trim())) clearFieldError("email");
    }
  };

  const shippingMethods: ShippingMethod[] = [
    { id: 'nova_poshta', name: t('checkout.methods.nova_poshta'), time: "1-2 business days" },
  ];

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (citySearchRef.current && !citySearchRef.current.contains(event.target as Node)) {
        setShowCitySuggestions(false);
      }
      if (departmentSearchRef.current && !departmentSearchRef.current.contains(event.target as Node)) {
        setShowDepartmentSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const fetchTopCities = async () => {
      const results = await Promise.all(
        TOP_CITY_NAMES.map(async (name) => {
          const data = await callNovaPoshta<NovaPoshtaCity>("getCities", {
            FindByString: name,
            Limit: "5",
          });
          return data.find((city) => city.Description === name) ?? data[0] ?? null;
        }),
      );
      setTopCities(results.filter((city): city is NovaPoshtaCity => city !== null));
    };

    fetchTopCities();
  }, []);

  useEffect(() => {
    if (citySearch.trim().length < 2) {
      setCities([]);
      return;
    }

    const timer = setTimeout(async () => {
      setIsCitiesLoading(true);
      try {
        const data = await callNovaPoshta<NovaPoshtaCity>("getCities", {
          FindByString: citySearch.trim(),
          Limit: "10",
        });
        setCities(data);
      } catch (error) {
        console.error("Error fetching cities:", error);
      } finally {
        setIsCitiesLoading(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [citySearch]);

  useEffect(() => {
    if (!formData.cityRef) {
      setDepartments([]);
      setDepartmentSearch("");
      return;
    }

    const fetchDepartments = async () => {
      setIsDepartmentsLoading(true);
      try {
        const data = await callNovaPoshta<NovaPoshtaWarehouse>("getWarehouses", {
          CityRef: formData.cityRef,
        });
        setDepartments(data);
      } catch (error) {
        console.error("Error fetching departments:", error);
      } finally {
        setIsDepartmentsLoading(false);
      }
    };

    fetchDepartments();
  }, [formData.cityRef]);

  const normalizedCitySearch = citySearch.trim().toLowerCase();
  const filteredTopCities = topCities.filter((city) =>
    !normalizedCitySearch || city.Description.toLowerCase().includes(normalizedCitySearch),
  );
  const citySuggestions =
    normalizedCitySearch.length >= 2
      ? (cities.length > 0 ? cities : filteredTopCities)
      : filteredTopCities;

  const normalizedDepartmentSearch = departmentSearch.trim().toLowerCase();
  const filteredDepartments = departments.filter((department) =>
    !normalizedDepartmentSearch ||
    department.Description.toLowerCase().includes(normalizedDepartmentSearch),
  );

  const selectCity = (city: NovaPoshtaCity) => {
    setFormData((prev) => ({
      ...prev,
      city: city.Description,
      cityRef: city.Ref,
      department: "",
      departmentRef: "",
    }));
    setCitySearch(city.Description);
    setDepartmentSearch("");
    setCities([]);
    setShowCitySuggestions(false);
    clearFieldError("city");
    clearFieldError("department");
  };

  const selectDepartment = (department: NovaPoshtaWarehouse) => {
    setFormData((prev) => ({
      ...prev,
      department: department.Description,
      departmentRef: department.Ref,
    }));
    setDepartmentSearch(department.Description);
    setShowDepartmentSuggestions(false);
    clearFieldError("department");
  };

  const resolveCityFromSearch = (data: typeof formData): typeof formData => {
    if (data.cityRef) return data;
    const query = citySearch.trim().toLowerCase();
    if (!query) return data;

    const match =
      citySuggestions.find((city) => city.Description.toLowerCase() === query) ??
      cities.find((city) => city.Description.toLowerCase() === query) ??
      topCities.find((city) => city.Description.toLowerCase() === query);

    if (!match) return data;
    return {
      ...data,
      city: match.Description,
      cityRef: match.Ref,
      department: "",
      departmentRef: "",
    };
  };

  const resolveDepartmentFromSearch = (
    data: typeof formData,
  ): typeof formData => {
    if (data.departmentRef || !data.cityRef) return data;
    const query = departmentSearch.trim().toLowerCase();
    if (!query) return data;

    const match = departments.find(
      (department) => department.Description.toLowerCase() === query,
    );
    if (!match) return data;
    return {
      ...data,
      department: match.Description,
      departmentRef: match.Ref,
    };
  };

  const currentMethod = shippingMethods.find(m => m.id === selectedMethod)!;

  const getSubmitErrorMessage = (error: unknown) => {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "";

    const validationPatterns = [
      "Privacy consent is required",
      "Full name is required",
      "phone number is required",
      "email address is required",
      "Order must include at least one product",
    ];

    if (validationPatterns.some((pattern) => message.includes(pattern))) {
      return message;
    }

    return t("checkout.errors.submit_failed");
  };

  const validateShipping = (data = formData) => {
    const newErrors: Record<string, string> = {};
    if (!data.fullName.trim()) newErrors.fullName = t('checkout.errors.name_required');

    if (!isValidPhone(data.phone)) newErrors.phone = t('checkout.errors.phone_invalid');

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(data.email.trim())) {
      newErrors.email = t('checkout.errors.email_invalid');
    }
    
    if (selectedMethod === 'nova_poshta') {
      if (!data.cityRef) newErrors.city = t('checkout.errors.city_required');
      if (!data.departmentRef) newErrors.department = t('checkout.errors.department_required');
    } else if (selectedMethod !== 'pickup') {
      if (!data.address.trim()) newErrors.address = t('checkout.errors.address_required');
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateOrder = () => {
    const newErrors: Record<string, string> = {};
    if (!privacyConsent) newErrors.privacyConsent = t('checkout.errors.consent_required');

    setErrors((prev) => ({ ...prev, ...newErrors }));
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    let syncedData = syncContactFieldsFromDom();
    syncedData = resolveCityFromSearch(syncedData);
    syncedData = resolveDepartmentFromSearch(syncedData);

    if (syncedData.cityRef && syncedData.city !== citySearch) {
      setCitySearch(syncedData.city);
    }
    if (syncedData.departmentRef && syncedData.department !== departmentSearch) {
      setDepartmentSearch(syncedData.department);
    }

    setFormData(syncedData);
    if (validateShipping(syncedData)) {
      setStep("summary");
      window.scrollTo(0, 0);
    }
  };

  const handlePlaceOrder = async () => {
    if (isSubmittingRef.current || !validateOrder()) {
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const result = await submitOrder({
        data: {
          privacyConsent: true,
          consentTimestamp: new Date().toISOString(),
          subtotal: totalPrice,
          total: totalPrice,
          items: activeItems.map((item) => ({
            id: item.id,
            name: item.name,
            quantity: item.quantity,
            price: item.price,
            category: item.category,
            stone: item.selectedStone,
            stoneColor: item.selectedStoneColor,
            size: item.selectedSize,
          })),
          shipping: {
            fullName: formData.fullName,
            phone: formData.phone,
            email: formData.email.trim(),
            city: formData.city,
            department: formData.department,
            address: formData.address,
            shippingMethod: currentMethod.name,
            shippingCost: 0,
          },
          comment: formData.comment || undefined,
          locale: i18n.language,
        },
      });

      setOrderId(result.orderId);
      setStep('success');
      clearCart();
      window.scrollTo(0, 0);
    } catch (error) {
      setSubmitError(getSubmitErrorMessage(error));
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (activeItems.length === 0 && step !== 'success') {
    return (
      <main className="min-h-screen bg-[#fdfaf7] px-6 py-8 flex items-center justify-center">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-[#1a1a1a] mb-4">{t('cart.empty')}</h2>
          <Link to="/" className="text-[#b3917d] font-bold hover:underline">
            {t('cart.continue_shopping')}
          </Link>
        </div>
      </main>
    );
  }

  if (step === 'success') {

    return (
      <main className="min-h-screen bg-[#fdfaf7] px-6 py-12 md:py-24 flex items-center justify-center">
        <div className="max-w-md w-full bg-white rounded-[40px] p-8 md:p-12 shadow-sm text-center">
          <div className="mx-auto w-20 h-20 bg-[#f7f3ef] rounded-full flex items-center justify-center mb-6">
            <CheckCircle2 className="h-10 w-10 text-[#b3917d]" />
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-[#1a1a1a]">
            {t('checkout.success_title')}
          </h1>
          <p className="mt-3 text-sm md:text-base text-[#6b5f59] leading-relaxed">
            {t('checkout.success_subtitle')}
          </p>

          {orderId && (
            <div className="mt-6 rounded-[28px] bg-[#f7f3ef] p-5 text-left">
              <p className="text-[11px] uppercase tracking-[0.15em] font-bold text-[#a19690]">
                {t('checkout.success_order_number')}
              </p>
              <p className="mt-1 text-2xl font-bold tracking-[0.12em] text-[#1a1a1a]">
                {formatDisplayOrderNumber(orderId)}
              </p>
              <p className="mt-2 text-sm text-[#6b5f59]">
                {t('checkout.success_email_sent', { email: formData.email })}
              </p>
            </div>
          )}

          <div className="mt-6 rounded-[28px] bg-[#f7f3ef] p-5 text-left">
            <div className="flex items-center gap-2 mb-3">
              <MessageCircle className="h-4 w-4 text-[#b3917d]" />
              <h2 className="text-sm font-bold text-[#1a1a1a]">
                {t('checkout.success_next_title')}
              </h2>
            </div>
            <p className="text-sm text-[#6b5f59] leading-relaxed">
              {t('checkout.success_next_desc')}
            </p>
            <a
              href={CONTACT_INFO.instagram.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-bold text-[#1a1a1a] shadow-sm transition-colors hover:text-[#b3917d]"
            >
              <Instagram className="h-4 w-4" />
              @{CONTACT_INFO.instagram.handle}
            </a>
          </div>

          <Link
            to="/"
            className="mt-8 block w-full rounded-[24px] bg-[#1a1a1a] py-4 text-white font-bold transition-all hover:bg-black"
          >
            {t('cart.continue_shopping')}
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#fdfaf7] px-6 py-8 md:px-12 pb-24 w-full">
      <header className="flex items-center gap-3 md:gap-4 mb-8 w-full">
        <button
          disabled={isSubmitting}
          onClick={() => step === 'summary' ? setStep('shipping') : navigate({ to: '/cart' })}
          className="flex h-10 w-10 md:h-12 md:w-12 shrink-0 items-center justify-center rounded-2xl bg-white shadow-sm hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label={t("common.back")}
        >
          <ChevronLeft className="h-5 w-5 md:h-6 md:w-6 text-[#1a1a1a]" />
        </button>
        <h1 className="flex-1 min-w-0 text-lg md:text-xl font-bold text-[#1a1a1a]">
          {step === 'shipping' ? t('checkout.shipping_info') : t('checkout.confirm_order')}
        </h1>
        <div className="flex shrink-0 items-center gap-2 md:gap-3">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      <div className="mx-auto max-w-4xl grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Left Column: Forms or Summary */}
        <div className="space-y-6">
          {step === 'shipping' ? (
            <form
              ref={shippingFormRef}
              autoComplete="on"
              className="bg-white rounded-[32px] p-6 md:p-8 shadow-sm space-y-6"
              onSubmit={(e) => e.preventDefault()}
            >
              <div className="space-y-4">
                <div>
                  <label htmlFor="checkout-full-name" className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                    {t('checkout.full_name')}
                  </label>
                  <input
                    id="checkout-full-name"
                    name="fullName"
                    type="text"
                    autoComplete="name"
                    value={formData.fullName}
                    onChange={(e) => updateContactField("fullName", e.target.value)}
                    onInput={(e) => updateContactField("fullName", e.currentTarget.value)}
                    className={`w-full h-14 rounded-2xl bg-[#fdfaf7] px-4 outline-none border-2 transition-all ${
                      errors.fullName ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                    }`}
                    placeholder={t('checkout.placeholder_full_name')}
                  />
                  {errors.fullName && <p className="mt-1 text-xs text-red-500 px-1">{errors.fullName}</p>}
                </div>

                <div>
                  <label htmlFor="checkout-phone" className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                    {t('checkout.phone')}
                  </label>
                  <input
                    id="checkout-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    inputMode="tel"
                    value={formData.phone}
                    onChange={(e) => updateContactField("phone", e.target.value)}
                    onInput={(e) => updateContactField("phone", e.currentTarget.value)}
                    className={`w-full h-14 rounded-2xl bg-[#fdfaf7] px-4 outline-none border-2 transition-all ${
                      errors.phone ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                    }`}
                    placeholder="+380 99 999 99 99"
                  />
                  {errors.phone && <p className="mt-1 text-xs text-red-500 px-1">{errors.phone}</p>}
                </div>

                <div>
                  <label htmlFor="checkout-email" className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                    {t('checkout.email')}
                  </label>
                  <input
                    id="checkout-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={formData.email}
                    onChange={(e) => updateContactField("email", e.target.value)}
                    onInput={(e) => updateContactField("email", e.currentTarget.value)}
                    className={`w-full h-14 rounded-2xl bg-[#fdfaf7] px-4 outline-none border-2 transition-all ${
                      errors.email ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                    }`}
                    placeholder={t('checkout.placeholder_email')}
                  />
                  {errors.email && <p className="mt-1 text-xs text-red-500 px-1">{errors.email}</p>}
                  <p className="mt-1.5 text-xs text-[#a19690] px-1">{t('checkout.email_hint')}</p>
                </div>

                {selectedMethod === 'nova_poshta' ? (
                  <div className="space-y-4">
                    <div className="relative" ref={citySearchRef}>
                      <label className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                        {t('checkout.city')}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={citySearch}
                          autoComplete="off"
                          onChange={(e) => {
                            const value = e.target.value;
                            setCitySearch(value);
                            setShowCitySuggestions(true);
                            if (value !== formData.city) {
                              setFormData((prev) => ({
                                ...prev,
                                city: "",
                                cityRef: "",
                                department: "",
                                departmentRef: "",
                              }));
                              setDepartmentSearch("");
                            }
                          }}
                          onFocus={() => setShowCitySuggestions(true)}
                          onBlur={() => {
                            // Delay so suggestion click can run first
                            window.setTimeout(() => {
                              setFormData((prev) => {
                                const resolved = resolveCityFromSearch(prev);
                                if (resolved.cityRef && !prev.cityRef) {
                                  setCitySearch(resolved.city);
                                  setDepartmentSearch("");
                                  clearFieldError("city");
                                }
                                return resolved;
                              });
                            }, 150);
                          }}
                          placeholder={t('checkout.search_city')}
                          className={`w-full h-14 rounded-2xl bg-[#fdfaf7] pl-12 pr-4 outline-none border-2 transition-all ${
                            errors.city ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                          }`}
                        />
                        <SearchIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-[#a19690]" />
                        {isCitiesLoading && (
                          <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 h-5 w-5 text-[#b3917d] animate-spin" />
                        )}
                      </div>
                      
                      {showCitySuggestions && (isCitiesLoading || citySuggestions.length > 0 || normalizedCitySearch.length >= 2) && (
                        <div className="absolute top-full left-0 right-0 z-50 mt-2 max-h-60 overflow-y-auto rounded-2xl bg-white p-2 shadow-xl border border-gray-100">
                          {normalizedCitySearch.length < 2 && filteredTopCities.length > 0 && (
                            <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-[#a19690]">
                              {t('checkout.popular_cities')}
                            </p>
                          )}
                          {isCitiesLoading ? (
                            <p className="px-3 py-2 text-sm text-[#6b5f59]">{t('checkout.searching')}</p>
                          ) : citySuggestions.length > 0 ? (
                            citySuggestions.map((city) => (
                              <button
                                key={city.Ref}
                                type="button"
                                onClick={() => selectCity(city)}
                                className="w-full text-left p-3 hover:bg-[#fdfaf7] rounded-xl transition-colors text-sm"
                              >
                                {city.Description}{city.AreaDescription ? `, ${city.AreaDescription}` : ""}
                              </button>
                            ))
                          ) : (
                            <p className="px-3 py-2 text-sm text-[#6b5f59]">{t('checkout.no_cities_found')}</p>
                          )}
                        </div>
                      )}
                      {errors.city && <p className="mt-1 text-xs text-red-500 px-1">{errors.city}</p>}
                    </div>

                    <div className="relative" ref={departmentSearchRef}>
                      <label className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                        {t('checkout.department')}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={departmentSearch}
                          autoComplete="off"
                          disabled={!formData.cityRef || isDepartmentsLoading}
                          onChange={(e) => {
                            const value = e.target.value;
                            setDepartmentSearch(value);
                            setShowDepartmentSuggestions(true);
                            if (value !== formData.department) {
                              setFormData((prev) => ({
                                ...prev,
                                department: "",
                                departmentRef: "",
                              }));
                            }
                          }}
                          onFocus={() => {
                            if (formData.cityRef) {
                              setShowDepartmentSuggestions(true);
                            }
                          }}
                          onBlur={() => {
                            window.setTimeout(() => {
                              setFormData((prev) => {
                                const resolved = resolveDepartmentFromSearch(prev);
                                if (resolved.departmentRef && !prev.departmentRef) {
                                  setDepartmentSearch(resolved.department);
                                  clearFieldError("department");
                                }
                                return resolved;
                              });
                            }, 150);
                          }}
                          placeholder={t('checkout.search_department')}
                          className={`w-full h-14 rounded-2xl bg-[#fdfaf7] pl-12 pr-4 outline-none border-2 transition-all disabled:opacity-50 ${
                            errors.department ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                          }`}
                        />
                        <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-[#a19690]" />
                        {isDepartmentsLoading && (
                          <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 h-5 w-5 text-[#b3917d] animate-spin" />
                        )}
                      </div>

                      {showDepartmentSuggestions && formData.cityRef && !isDepartmentsLoading && (
                        <div className="absolute top-full left-0 right-0 z-50 mt-2 max-h-60 overflow-y-auto rounded-2xl bg-white p-2 shadow-xl border border-gray-100">
                          {filteredDepartments.length > 0 ? (
                            filteredDepartments.map((department) => (
                              <button
                                key={department.Ref}
                                type="button"
                                onClick={() => selectDepartment(department)}
                                className="w-full text-left p-3 hover:bg-[#fdfaf7] rounded-xl transition-colors text-sm"
                              >
                                {department.Description}
                              </button>
                            ))
                          ) : (
                            <p className="px-3 py-2 text-sm text-[#6b5f59]">{t('checkout.no_departments_found')}</p>
                          )}
                        </div>
                      )}
                      {errors.department && <p className="mt-1 text-xs text-red-500 px-1">{errors.department}</p>}
                    </div>
                  </div>
                ) : selectedMethod !== 'pickup' ? (
                  <div>
                    <label className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                      {t('checkout.address')}
                    </label>
                    <textarea
                      value={formData.address}
                      onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                      className={`w-full h-32 rounded-2xl bg-[#fdfaf7] p-4 outline-none border-2 transition-all resize-none ${
                        errors.address ? 'border-red-200 focus:border-red-400' : 'border-transparent focus:border-[#b3917d]'
                      }`}
                      placeholder="City, Street, Building, Apartment"
                    />
                    {errors.address && <p className="mt-1 text-xs text-red-500 px-1">{errors.address}</p>}
                  </div>
                ) : null}

                <div>
                  <label className="block text-sm font-medium text-[#6b5f59] mb-2 px-1">
                    {t('checkout.comment')}
                  </label>
                  <textarea
                    value={formData.comment}
                    onChange={(e) => setFormData({ ...formData, comment: e.target.value })}
                    className="w-full h-28 rounded-2xl bg-[#fdfaf7] p-4 outline-none border-2 border-transparent focus:border-[#b3917d] transition-all resize-none"
                    placeholder={t('checkout.comment_placeholder')}
                  />
                </div>
              </div>


            </form>
          ) : (
            <div className="space-y-6">
              <div className="bg-white rounded-[32px] p-6 md:p-8 shadow-sm">
                <h3 className="text-lg font-bold text-[#1a1a1a] mb-4 flex items-center gap-2">
                  <Package className="h-5 w-5 text-[#b3917d]" />
                  {t('checkout.shipping_info')}
                </h3>
                <div className="space-y-2 text-[#6b5f59]">
                  <p className="font-bold text-[#1a1a1a]">{formData.fullName}</p>
                  <p>{formData.phone}</p>
                  <p>{formData.email}</p>
                  {selectedMethod === 'nova_poshta' ? (
                    <>
                      <p>{formData.city}</p>
                      <p>{formData.department}</p>
                    </>
                  ) : selectedMethod !== 'pickup' ? (
                    <p>{formData.address}</p>
                  ) : null}
                  <p className="pt-2 flex items-center gap-2 text-[#1a1a1a]">
                    <Truck className="h-4 w-4" />
                    {currentMethod.name}
                  </p>
                  {formData.comment && (
                    <p className="pt-2 text-sm italic text-[#6b5f59]">"{formData.comment}"</p>
                  )}
                </div>
              </div>

              <div className="bg-white rounded-[32px] p-6 md:p-8 shadow-sm">
                <h3 className="text-lg font-bold text-[#1a1a1a] mb-4 flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-green-600" />
                  {t('checkout.privacy_title')}
                </h3>
                <p className="text-sm text-[#6b5f59] leading-relaxed mb-2">
                  {t('checkout.privacy_note')}
                </p>
                <Link
                  to="/privacy"
                  className="text-sm font-bold text-[#b3917d] underline underline-offset-4 hover:text-[#9a7a68] transition-colors"
                >
                  {t('common.privacy_policy')}
                </Link>
                <label className="mt-4 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={privacyConsent}
                    onChange={(e) => {
                      setPrivacyConsent(e.target.checked);
                      if (e.target.checked && errors.privacyConsent) {
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next.privacyConsent;
                          return next;
                        });
                      }
                    }}
                    className="mt-1 h-4 w-4 rounded border-gray-300 text-[#b3917d] focus:ring-[#b3917d]"
                  />
                  <span className="text-sm text-[#6b5f59] leading-relaxed">
                    {t('checkout.privacy_consent')}
                  </span>
                </label>
                {errors.privacyConsent && (
                  <p className="mt-2 text-xs text-red-500">{errors.privacyConsent}</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Order Summary */}
        <div className="lg:sticky lg:top-8 h-fit space-y-6">
          <div className="bg-white rounded-[32px] p-6 md:p-8 shadow-sm">
            <h3 className="text-lg font-bold text-[#1a1a1a] mb-6">{t('checkout.order_summary')}</h3>
            
            <div className="max-h-64 overflow-y-auto pr-2 space-y-4 mb-8 custom-scrollbar">
              {activeItems.map((item) => {
                const { size, stoneType, stoneColor } = getCartItemVariants(item);
                return (
                <div key={getCartItemKey(item)} className="flex gap-4">
                  <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl bg-[#f7f3ef]">
                    <img
                      src={resolveProductImageUrl(item.imageUrl)}
                      alt={t(item.name)}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-[#1a1a1a] truncate">{t(item.name)}</p>
                    {(size || stoneType || stoneColor) && (
                      <p className="text-xs text-[#a19690] leading-snug">
                        {[
                          size && `${t('cart.size')}: ${size}`,
                          stoneType && `${t('cart.stone')}: ${stoneType}`,
                          stoneColor && `${t('cart.stone_color')}: ${stoneColor}`,
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    <p className="text-xs text-[#6b5f59]">{t('checkout.qty')}: {item.quantity}</p>
                    <p className="text-sm font-bold text-[#b3917d]">₴{item.price * item.quantity}</p>
                  </div>
                </div>
                );
              })}
            </div>

            <div className="space-y-3 pt-6 border-t border-gray-100">
              <div className="flex justify-between text-[#6b5f59]">
                <span>{t('checkout.subtotal')}</span>
                <span>₴{totalPrice}</span>
              </div>
              <div className="flex justify-between pt-3 border-t border-gray-100">
                <span className="text-lg font-bold text-[#1a1a1a]">{t('checkout.total')}</span>
                <span className="text-2xl font-bold text-[#1a1a1a]">
                  ₴{totalPrice}
                </span>
              </div>
            </div>

            {submitError && (
              <p className="mt-4 text-sm text-red-500 text-center">{submitError}</p>
            )}

            <button
              onClick={step === 'shipping' ? handleNext : handlePlaceOrder}
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="w-full mt-8 rounded-[24px] bg-[#1a1a1a] py-4 md:py-5 text-base md:text-lg font-bold text-white shadow-xl transition-all hover:bg-black active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {step === 'shipping' ? (
                <>{t('checkout.next_step')}</>
              ) : isSubmitting ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  {t('checkout.submitting')}
                </>
              ) : (
                <>
                  <CreditCard className="h-5 w-5" />
                  {t('checkout.place_order')}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
