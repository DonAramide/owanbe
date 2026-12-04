import { Injectable, Inject, Optional, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../database/database.tokens';
import type { UpsertVendorProfileDto } from './dto/upsert-vendor-profile.dto';
import { assertWorkspaceRole } from './workspace-role-gate';
import { VendorServicesService } from '../vendors/vendor-services.service';

export interface VendorVerificationDocumentView {
  url: string;
  name: string | null;
  uploadedAt: string | null;
}

/** Full vendor workspace profile — `vendor_profiles` only. */
export interface VendorWorkspaceProfileView {
  userId: string;
  vendorId: string | null;
  businessName: string;
  category: string;
  subcategory: string | null;
  yearsOfExperience: number | null;
  bio: string | null;
  businessDescription: string | null;
  servicesOffered: string[];
  /** First-class vendor_services rows (additive; may be empty before sync). */
  services: Array<{
    id: string;
    serviceKey: string;
    serviceName: string;
    serviceCode?: string;
    status: string;
    basePayoutMinor?: number | null;
    currency?: string | null;
    capabilities?: Array<{ key: string; label: string; provided: boolean }>;
    customExtras?: Array<{
      id: string;
      name: string;
      description: string | null;
      priceMinor: number | null;
      currency: string;
      active: boolean;
      isPublic: boolean;
    }>;
  }>;
  serviceAreas: string[];
  portfolioImages: string[];
  portfolioVideos: string[];
  portfolioWebsite: string | null;
  startingPrice: string | null;
  priceRange: string | null;
  teamSize: number | null;
  maxEventCapacity: number | null;
  availableForBookings: boolean;
  advanceBookingNotice: string | null;
  businessAddress: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  verificationDocuments: VendorVerificationDocumentView[];
  businessRegistrationNumber: string | null;
  taxId: string | null;
  socialLinks: Record<string, string>;
  logoUrl: string | null;
  coverImageUrl: string | null;
  onboardingStep: string;
  activatedAt: string | null;
}

@Injectable()
export class VendorProfileService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional() private readonly vendorServices?: VendorServicesService,
  ) {}

  /**
   * Strictly read-only (UO-08 D3): never creates a profile row, a vendor service row, grants a
   * role or changes workspace status. Without a row, `toView(…, null)` returns the established
   * default representation. (The additive backfill of `vendor_services` from the offered labels
   * used to run here; it now runs only on the write path, see `backfillServicesFromLabels`.)
   */
  async getProfile(tenantId: string, userId: string): Promise<VendorWorkspaceProfileView> {
    return this.toView(tenantId, userId, await this.loadRow(tenantId, userId));
  }

  /** Write-path only: additive backfill of vendor_services from legacy offered labels. */
  private async backfillServicesFromLabels(tenantId: string, userId: string): Promise<void> {
    const row = await this.loadRow(tenantId, userId);
    if (row?.vendor_id && this.vendorServices) {
      const existing = await this.vendorServices.listForVendor(tenantId, row.vendor_id);
      const offered = this.parseStringList(row.services_offered);
      if (existing.length === 0 && offered.length > 0) {
        await this.vendorServices.syncFromOfferedLabels(tenantId, row.vendor_id, offered);
      }
    }
  }

  /**
   * Upsert workspace fields on `vendor_profiles` only.
   * Never writes `users`, `attendee_profiles`, or `organizer_profiles`.
   * When servicesOffered is provided, syncs additive vendor_services rows.
   */
  async upsertProfile(
    tenantId: string,
    userId: string,
    dto: UpsertVendorProfileDto,
  ): Promise<VendorWorkspaceProfileView> {
    // Phase F: role gate before ANY write (never grants a role, never creates a row on rejection).
    await this.assertVendorWorkspace(userId);
    await this.ensureRow(tenantId, userId);

    const sets: string[] = [];
    const params: unknown[] = [userId, tenantId];

    const push = (column: string, value: unknown, cast?: string) => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast ?? ''}`);
    };

    if (dto.businessName !== undefined) {
      push('business_name', dto.businessName.trim());
    }
    if (dto.category !== undefined) {
      push('category', dto.category.trim());
    }
    if (dto.subcategory !== undefined) {
      push('subcategory', this.trimOrNull(dto.subcategory));
    }
    if (dto.yearsOfExperience !== undefined) {
      push('years_of_experience', dto.yearsOfExperience);
    }

    const bio = dto.businessDescription ?? dto.bio;
    if (bio !== undefined) {
      push('bio', this.trimOrNull(bio));
    }

    if (dto.servicesOffered !== undefined) {
      push('services_offered', JSON.stringify(this.cleanStringList(dto.servicesOffered, 48)), '::jsonb');
    }
    if (dto.serviceAreas !== undefined) {
      push('service_areas', JSON.stringify(this.cleanStringList(dto.serviceAreas, 48)), '::jsonb');
    }
    if (dto.portfolioImages !== undefined) {
      push('portfolio_images', JSON.stringify(this.cleanStringList(dto.portfolioImages, 40)), '::jsonb');
    }
    if (dto.portfolioVideos !== undefined) {
      push('portfolio_videos', JSON.stringify(this.cleanStringList(dto.portfolioVideos, 20)), '::jsonb');
    }
    if (dto.portfolioWebsite !== undefined) {
      push('portfolio_website', this.trimOrNull(dto.portfolioWebsite));
    }
    if (dto.startingPrice !== undefined) {
      push('starting_price', this.trimOrNull(dto.startingPrice));
    }
    if (dto.priceRange !== undefined) {
      push('price_range', this.trimOrNull(dto.priceRange));
    }
    if (dto.teamSize !== undefined) {
      push('team_size', dto.teamSize);
    }
    if (dto.maxEventCapacity !== undefined) {
      push('max_event_capacity', dto.maxEventCapacity);
    }
    if (dto.availableForBookings !== undefined) {
      push('available_for_bookings', dto.availableForBookings);
    }
    if (dto.advanceBookingNotice !== undefined) {
      push('advance_booking_notice', this.trimOrNull(dto.advanceBookingNotice));
    }
    if (dto.businessAddress !== undefined) {
      push('business_address', this.trimOrNull(dto.businessAddress));
    }
    if (dto.city !== undefined) {
      push('city', this.trimOrNull(dto.city));
    }
    if (dto.state !== undefined) {
      push('state', this.trimOrNull(dto.state));
    }
    if (dto.country !== undefined) {
      push('country', this.trimOrNull(dto.country));
    }
    if (dto.contactPhone !== undefined) {
      push('contact_phone', this.trimOrNull(dto.contactPhone));
    }
    if (dto.contactEmail !== undefined) {
      push('contact_email', this.trimOrNull(dto.contactEmail)?.toLowerCase() ?? null);
    }
    if (dto.verificationDocuments !== undefined) {
      push(
        'verification_documents',
        JSON.stringify(this.cleanDocuments(dto.verificationDocuments)),
        '::jsonb',
      );
    }
    if (dto.businessRegistrationNumber !== undefined) {
      push('business_registration_number', this.trimOrNull(dto.businessRegistrationNumber));
    }
    if (dto.taxId !== undefined) {
      push('tax_id', this.trimOrNull(dto.taxId));
    }
    if (dto.socialLinks !== undefined) {
      push('social_links', JSON.stringify(this.cleanSocialLinks(dto.socialLinks)), '::jsonb');
    }
    if (dto.logoUrl !== undefined) {
      push('logo_url', dto.logoUrl === null ? null : this.trimOrNull(dto.logoUrl));
    }
    if (dto.coverImageUrl !== undefined) {
      push('cover_image_url', dto.coverImageUrl === null ? null : this.trimOrNull(dto.coverImageUrl));
    }

    if (sets.length > 0) {
      sets.push('updated_at = now()');
      await this.pool.query(
        `UPDATE vendor_profiles SET ${sets.join(', ')} WHERE user_id = $1 AND tenant_id = $2`,
        params,
      );
    }

    if (dto.servicesOffered !== undefined && this.vendorServices) {
      const row = await this.loadRow(tenantId, userId);
      const vendorId = row?.vendor_id ?? null;
      if (vendorId) {
        const pricesByName: Record<string, number> = {};
        for (const p of dto.servicePrices ?? []) {
          const name = String(p.name ?? '').trim();
          const minor = Number(p.basePayoutMinor);
          if (name && Number.isFinite(minor) && minor > 0) {
            pricesByName[name] = Math.floor(minor);
          }
        }
        await this.vendorServices.syncFromOfferedLabels(
          tenantId,
          vendorId,
          this.cleanStringList(dto.servicesOffered, 48),
          Object.keys(pricesByName).length > 0 ? pricesByName : undefined,
        );
      }
    } else if (dto.servicePrices !== undefined && this.vendorServices) {
      const row = await this.loadRow(tenantId, userId);
      const vendorId = row?.vendor_id ?? null;
      if (vendorId) {
        await this.vendorServices.applyServicePrices(
          tenantId,
          vendorId,
          (dto.servicePrices ?? []).map((p) => ({
            name: String(p.name ?? ''),
            basePayoutMinor: Number(p.basePayoutMinor),
          })),
        );
      }
    }

    await this.backfillServicesFromLabels(tenantId, userId);
    return this.getProfile(tenantId, userId);
  }

  /** 403 VENDOR_WORKSPACE_REQUIRED unless the user holds a vendor-workspace role. Read-only. */
  async assertVendorWorkspace(userId: string): Promise<void> {
    await assertWorkspaceRole(this.pool, userId, 'vendor', 'saving a vendor profile');
  }

  async patchOwnService(
    tenantId: string,
    userId: string,
    serviceId: string,
    body: {
      status?: string;
      capabilities?: Array<{ key: string; label: string; provided?: boolean }>;
      customExtras?: Array<Record<string, unknown>>;
    },
  ) {
    // UO-08 D5 / Phase F: authorize FIRST. A user without the vendor workspace role is rejected
    // (403) before any statement that could create a vendor profile, role or other record.
    await assertWorkspaceRole(this.pool, userId, 'vendor', 'managing vendor services');
    // Resolve the caller's own vendor with READ-ONLY lookups (tenant + owner scoped). The old
    // ensureRow() side effect (creating/linking a vendor_profiles row) is intentionally gone:
    // a service PATCH never needs to write the profile row.
    const row = await this.loadRow(tenantId, userId);
    let vendorId = row?.vendor_id ?? null;
    if (!vendorId) {
      const { rows } = await this.pool.query<{ id: string }>(
        `SELECT id FROM vendors WHERE tenant_id = $1 AND owner_user_id = $2 LIMIT 1`,
        [tenantId, userId],
      );
      vendorId = rows[0]?.id ?? null;
    }
    if (!vendorId || !this.vendorServices) {
      throw new NotFoundException({ code: 'VENDOR_NOT_FOUND', message: 'Vendor not found' });
    }
    const status =
      body.status === 'active' || body.status === 'inactive' ? body.status : undefined;
    const capabilities = Array.isArray(body.capabilities)
      ? body.capabilities.map((c) => ({
          key: String(c.key ?? ''),
          label: String(c.label ?? c.key ?? ''),
          provided: c.provided === true,
        }))
      : undefined;
    const customExtras = Array.isArray(body.customExtras) ? body.customExtras : undefined;
    return this.vendorServices.patchOwnedService({
      tenantId,
      vendorId,
      serviceId,
      status,
      capabilities,
      customExtras: customExtras as never,
    });
  }

  private async ensureRow(tenantId: string, userId: string): Promise<void> {
    let vendorId: string | null = null;
    const { rows: vendorRows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM vendors WHERE tenant_id = $1 AND owner_user_id = $2 LIMIT 1`,
      [tenantId, userId],
    );
    vendorId = vendorRows[0]?.id ?? null;

    await this.pool.query(
      `INSERT INTO vendor_profiles (tenant_id, user_id, vendor_id, onboarding_step, updated_at)
       VALUES ($1, $2, $3, 'in_progress', now())
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET
         vendor_id = COALESCE(vendor_profiles.vendor_id, EXCLUDED.vendor_id)`,
      [tenantId, userId, vendorId],
    );
  }

  private async loadRow(tenantId: string, userId: string) {
    const { rows } = await this.pool.query<{
      vendor_id: string | null;
      business_name: string;
      category: string;
      subcategory: string | null;
      years_of_experience: number | null;
      bio: string | null;
      services_offered: unknown;
      service_areas: unknown;
      portfolio_images: unknown;
      portfolio_videos: unknown;
      portfolio_website: string | null;
      starting_price: string | null;
      price_range: string | null;
      team_size: number | null;
      max_event_capacity: number | null;
      available_for_bookings: boolean;
      advance_booking_notice: string | null;
      business_address: string | null;
      city: string | null;
      state: string | null;
      country: string | null;
      contact_phone: string | null;
      contact_email: string | null;
      verification_documents: unknown;
      business_registration_number: string | null;
      tax_id: string | null;
      social_links: unknown;
      logo_url: string | null;
      cover_image_url: string | null;
      onboarding_step: string;
      activated_at: Date | null;
    }>(
      `SELECT vendor_id, business_name, category, subcategory, years_of_experience, bio,
              services_offered, service_areas, portfolio_images, portfolio_videos, portfolio_website,
              starting_price, price_range, team_size, max_event_capacity,
              available_for_bookings, advance_booking_notice,
              business_address, city, state, country, contact_phone, contact_email,
              verification_documents, business_registration_number, tax_id, social_links,
              logo_url, cover_image_url, onboarding_step, activated_at
       FROM vendor_profiles
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    );
    return rows[0] ?? null;
  }

  private async toView(
    tenantId: string,
    userId: string,
    row: NonNullable<Awaited<ReturnType<VendorProfileService['loadRow']>>> | null,
  ): Promise<VendorWorkspaceProfileView> {
    const services =
      row?.vendor_id && this.vendorServices
        ? (
            await this.vendorServices.listForVendor(tenantId, row.vendor_id, {
              includeInactive: true,
            })
          ).map((s) => ({
            id: s.id,
            serviceKey: s.serviceKey,
            serviceName: s.serviceName,
            serviceCode: s.serviceCode,
            status: s.status,
            basePayoutMinor: s.basePayoutMinor,
            currency: s.currency,
            capabilities: s.capabilities,
            customExtras: s.customExtras,
          }))
        : [];

    if (!row) {
      return {
        userId,
        vendorId: null,
        businessName: '',
        category: '',
        subcategory: null,
        yearsOfExperience: null,
        bio: null,
        businessDescription: null,
        servicesOffered: [],
        services: [],
        serviceAreas: [],
        portfolioImages: [],
        portfolioVideos: [],
        portfolioWebsite: null,
        startingPrice: null,
        priceRange: null,
        teamSize: null,
        maxEventCapacity: null,
        availableForBookings: true,
        advanceBookingNotice: null,
        businessAddress: null,
        city: null,
        state: null,
        country: null,
        contactPhone: null,
        contactEmail: null,
        verificationDocuments: [],
        businessRegistrationNumber: null,
        taxId: null,
        socialLinks: {},
        logoUrl: null,
        coverImageUrl: null,
        onboardingStep: 'not_started',
        activatedAt: null,
      };
    }

    const bio = row.bio;
    return {
      userId,
      vendorId: row.vendor_id,
      businessName: row.business_name ?? '',
      category: row.category ?? '',
      subcategory: row.subcategory,
      yearsOfExperience: row.years_of_experience,
      bio,
      businessDescription: bio,
      servicesOffered: this.parseStringList(row.services_offered),
      services,
      serviceAreas: this.parseStringList(row.service_areas),
      portfolioImages: this.parseStringList(row.portfolio_images),
      portfolioVideos: this.parseStringList(row.portfolio_videos),
      portfolioWebsite: row.portfolio_website,
      startingPrice: row.starting_price,
      priceRange: row.price_range,
      teamSize: row.team_size,
      maxEventCapacity: row.max_event_capacity,
      availableForBookings: row.available_for_bookings ?? true,
      advanceBookingNotice: row.advance_booking_notice,
      businessAddress: row.business_address,
      city: row.city,
      state: row.state,
      country: row.country,
      contactPhone: row.contact_phone,
      contactEmail: row.contact_email,
      verificationDocuments: this.parseDocuments(row.verification_documents),
      businessRegistrationNumber: row.business_registration_number,
      taxId: row.tax_id,
      socialLinks: this.parseSocialLinks(row.social_links),
      logoUrl: row.logo_url,
      coverImageUrl: row.cover_image_url,
      onboardingStep: row.onboarding_step || 'not_started',
      activatedAt: row.activated_at?.toISOString() ?? null,
    };
  }

  private trimOrNull(value: string): string | null {
    const t = value.trim();
    return t.length > 0 ? t : null;
  }

  private cleanStringList(items: string[], max: number): string[] {
    return items
      .map((i) => String(i).trim())
      .filter((i) => i.length > 0)
      .slice(0, max);
  }

  private parseStringList(raw: unknown): string[] {
    if (Array.isArray(raw)) {
      return raw.map((e) => String(e)).filter((e) => e.trim().length > 0);
    }
    if (typeof raw === 'string') {
      try {
        return this.parseStringList(JSON.parse(raw));
      } catch {
        return [];
      }
    }
    return [];
  }

  private cleanSocialLinks(raw: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw ?? {})) {
      const key = String(k).trim().toLowerCase().slice(0, 40);
      const val = String(v ?? '').trim().slice(0, 2048);
      if (key && val) out[key] = val;
    }
    return out;
  }

  private parseSocialLinks(raw: unknown): Record<string, string> {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return this.cleanSocialLinks(raw as Record<string, string>);
    }
    if (typeof raw === 'string') {
      try {
        return this.parseSocialLinks(JSON.parse(raw));
      } catch {
        return {};
      }
    }
    return {};
  }

  private cleanDocuments(
    docs: Array<{ url: string; name?: string; uploadedAt?: string }>,
  ): VendorVerificationDocumentView[] {
    return docs
      .map((d) => ({
        url: String(d.url ?? '').trim().slice(0, 2048),
        name: d.name ? String(d.name).trim().slice(0, 240) : null,
        uploadedAt: d.uploadedAt ? String(d.uploadedAt).trim().slice(0, 64) : null,
      }))
      .filter((d) => d.url.length > 0)
      .slice(0, 20);
  }

  private parseDocuments(raw: unknown): VendorVerificationDocumentView[] {
    let list: unknown[] = [];
    if (Array.isArray(raw)) list = raw;
    else if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        return [];
      }
    }
    return this.cleanDocuments(
      list.map((item) => {
        if (typeof item === 'string') return { url: item };
        const o = (item ?? {}) as Record<string, unknown>;
        return {
          url: String(o.url ?? ''),
          name: o.name != null ? String(o.name) : undefined,
          uploadedAt: o.uploadedAt != null ? String(o.uploadedAt) : undefined,
        };
      }),
    );
  }
}
