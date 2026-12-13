import type {StaffCabinet} from "./staff-protocol.js";

export type Role = "client" | "driver";
export type LoginRole = Role | "admin" | "staff";
export type StaffSource = "drivers" | "workers";

export interface NodeInfo {
  name: string;
  personalCabinetsAvailable: boolean;
  adminAvailable: boolean;
  staffAvailable: boolean;
}

export interface StaffAccount {
  sourceTable: StaffSource;
  personnelNumber: string;
  name: string;
  point: string | null;
  email: string | null;
  hasAccount: boolean;
}

export interface Point {
  name: string;
  address: string;
  phone: string;
}

interface Profile {
  name: string;
  phone: string;
}

export interface OrderEvent {
  label: string;
  code: string;
  point: string | null;
  at: string;
}

export interface Order {
  trackNumber: string;
  sent: boolean;
  received: boolean;
  origin: string | null;
  destination: string | null;
  createdAt: string;
  history: OrderEvent[];
  location: string | null;
}

export interface Cargo {
  trackNumber: string;
  type: string;
  weight: number;
  length: number;
  width: number;
  height: number;
}

export interface Trip {
  number: string;
  route: string | null;
  origin: Point | null;
  destination: Point | null;
  regNumber: string | null;
  vehicleType: string | null;
  planDepart: string;
  planArrive: string;
  departed: string | null;
  arrived: string | null;
  cargo: Cargo[];
}

export type Cabinet =
  | {
      role: "client";
      profile: Profile & {email: string | null};
      orders: Order[];
    }
  | {
      role: "driver";
      profile: Profile & {driverCode: string; license: string; licenseUntil: string};
      trips: Trip[];
    }
  | {
      role: "admin";
      staff: StaffAccount[];
    }
  | StaffCabinet;
