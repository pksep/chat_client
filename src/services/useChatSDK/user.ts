import { User, Topic } from '@pksep/zod-shared-chat';
import { Reqi } from '@pksep/reqi';
import { readJson } from './read-json';
import { CHAT_CONTENT_REQUEST_TIMEOUT_MS, withNetworkTimeout } from '../../utils/network-timeout';
import { SearchParams, PaginatedResponse } from './types';
import type { UserStatusValue } from '../../utils/userStatus';
import type {
  CustomBackgroundApi,
  CustomBackgroundImage,
  CustomBackgroundKind,
  CustomBackgroundMetadata
} from '../customBackgroundLibrary';

export interface ChatUserInterface extends CustomBackgroundApi {
  getUsers(params?: SearchParams): Promise<PaginatedResponse<User>>;
  createUser(userData: Partial<User>): Promise<User>;
  getUserProfile(userId: string): Promise<User>;
  getUserProfileDetails(userId: string): Promise<UserProfileDetails>;
  getYearReview(year: number): Promise<YearReview>;
  updateUserAbout(
    about: string | null
  ): Promise<User & { about: string | null }>;
  updateUserProfile(userId: string, profileData: Partial<User>): Promise<User>;
  removeUserStatusPreset(status: UserStatusValue): Promise<User>;
  getRecentTopics(userId: string): Promise<Topic[]>;
}

export interface UserProfileDetails {
  about: string | null;
  archived: boolean;
  responseMinutes: number | null;
}

interface YearReviewContact {
  id?: string;
  name: string;
  avatar: string | null;
}

export interface YearReview {
  year: number;
  periodEnd?: string;
  timeZone: 'Europe/Moscow';
  messageCount: number;
  reaction: string | null;
  frequentContact: YearReviewContact | null;
  busiestChat: YearReviewContact | null;
  longestStreakDays: number;
  busiestHour: number | null;
  hourlyActivity: Array<{ hour: number; messageCount: number }>;
}

export class ChatUser implements ChatUserInterface {
  private reqi: Reqi;
  private legacyYearReview = true;

  constructor(reqi: Reqi) {
    this.reqi = reqi;
  }

  async getCustomBackgrounds(
    kind: CustomBackgroundKind
  ): Promise<CustomBackgroundMetadata[]> {
    const response = await this.reqi.get(`/users/backgrounds/${kind}`, {
      parsed: false
    });
    if (!response.ok) throw new Error('Не удалось загрузить список фонов');
    return response.json();
  }

  async getCustomBackground(
    kind: CustomBackgroundKind,
    id: string
  ): Promise<CustomBackgroundImage> {
    const response = await this.reqi.get(
      `/users/backgrounds/${kind}/${encodeURIComponent(id)}`,
      { parsed: false }
    );
    if (!response.ok) throw new Error('Не удалось загрузить фон');
    return response.json();
  }

  async saveCustomBackground(
    kind: CustomBackgroundKind,
    image: CustomBackgroundImage
  ): Promise<CustomBackgroundMetadata> {
    const response = await this.reqi.post(
      `/users/backgrounds/${kind}`,
      { id: image.id, dataUrl: image.dataUrl, createdAt: image.createdAt },
      { parsed: false }
    );
    if (!response.ok) throw new Error('Не удалось сохранить фон на сервере');
    return response.json();
  }

  async deleteCustomBackground(
    kind: CustomBackgroundKind,
    id: string
  ): Promise<void> {
    const response = await this.reqi.sendRequest(
      `/users/backgrounds/${kind}/${encodeURIComponent(id)}`,
      { request: { method: 'DELETE' }, parsed: false }
    );
    if (!response.ok) throw new Error('Не удалось удалить фон');
  }

  async getUsers(params?: SearchParams): Promise<PaginatedResponse<User>> {
    const queryParams = new URLSearchParams();

    if (params?.search) queryParams.append('search', params.search);
    if (params?.page !== undefined && params?.page !== null)
      queryParams.append('page', params.page.toString());
    if (params?.limit !== undefined && params?.limit !== null)
      queryParams.append('limit', params.limit.toString());

    const queryString = queryParams.toString();
    const endpoint = `/users${queryString ? `?${queryString}` : ''}`;

    try {
      return await readJson<PaginatedResponse<User>>(this.reqi, endpoint, {
        timeoutMs: CHAT_CONTENT_REQUEST_TIMEOUT_MS
      });
    } catch (error) {
      throw new Error(`Failed to fetch users: ${(error as Error).message}`);
    }
  }

  async createUser(userData: Partial<User>): Promise<User> {
    try {
      const response = (await this.reqi.post<User>('/users', userData, {
        parsed: false
      })) as any;
      const data = await response.json();
      return data;
    } catch (error) {
      throw new Error(`Failed to create user: ${(error as Error).message}`);
    }
  }

  async getUserProfile(userId: string): Promise<User> {
    try {
      return await readJson<User>(this.reqi, `/users/${userId}`);
    } catch (error) {
      throw new Error(
        `Failed to fetch user profile: ${(error as Error).message}`
      );
    }
  }

  async getUserProfileDetails(userId: string): Promise<UserProfileDetails> {
    const details = await readJson<UserProfileDetails>(
      this.reqi,
      `/users/${encodeURIComponent(userId)}/profile-details`
    );
    if (typeof details?.archived !== 'boolean')
      throw new Error('Не удалось загрузить данные профиля');
    return details;
  }

  async getYearReview(year: number): Promise<YearReview> {
    return withNetworkTimeout(async signal => {
      const currentPath = '/users/me/year-review';
      const legacyPath = `${currentPath}/2026`;
      const get = (path: string) => this.reqi.get(path, { parsed: false, request: { signal } });
      let legacy = year === 2026 && this.legacyYearReview;
      let response = await get(legacy ? legacyPath : currentPath);
      if (year === 2026 && response.status === 404) {
        legacy = !legacy;
        response = await get(legacy ? legacyPath : currentPath);
      }

      if (!response.ok) throw new Error('Не удалось загрузить итоги года');
      const review = await response.json() as YearReview;
      if (review?.year !== year || !Array.isArray(review.hourlyActivity)) {
        throw new Error('Не удалось загрузить итоги года');
      }
      this.legacyYearReview = legacy;
      return review;
    }, CHAT_CONTENT_REQUEST_TIMEOUT_MS);
  }

  async updateUserAbout(
    about: string | null
  ): Promise<User & { about: string | null }> {
    const response = await this.reqi.patch(
      '/users',
      { about },
      { parsed: false }
    );
    if (!response.ok) throw new Error('Не удалось сохранить описание профиля');
    const profile = await response.json();
    if (profile.about !== about)
      throw new Error('Сервер не подтвердил сохранение описания');
    return profile;
  }

  async updateUserProfile(
    userId: string,
    profileData: Partial<User>
  ): Promise<User> {
    try {
      const response = (await this.reqi.patch<User>('/users', profileData, {
        parsed: false
      })) as any;
      const data = await response.json();
      return data;
    } catch (error) {
      throw new Error(
        `Failed to update user profile: ${(error as Error).message}`
      );
    }
  }

  async removeUserStatusPreset(status: UserStatusValue): Promise<User> {
    const response = await this.reqi.sendRequest('/users/status-presets', {
      request: { method: 'DELETE', body: status },
      parsed: false
    });
    return response.json();
  }

  async getRecentTopics(userId: string): Promise<Topic[]> {
    try {
      return await readJson<Topic[]>(
        this.reqi,
        `/users/${userId}/recent-topics`
      );
    } catch (error) {
      throw new Error(
        `Failed to fetch recent topics: ${(error as Error).message}`
      );
    }
  }
}
