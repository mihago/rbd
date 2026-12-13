export type StaffRole = "point" | "hr" | "transport" | "economy";
export type ReferenceKind = "points" | "routes" | "vehicles" | "cargoTypes" | "statuses" | "vehicleTypes" | "zones";
export type Cell = string | number | null;
export type Row = Record<string, Cell>;

export interface Choice {
  id: string;
  name: string;
}

export interface PointClient extends Choice {
  phone: string;
  email: string | null;
  passport: string | null;
}

export interface StaffOrder {
  id: string;
  track: string;
  origin: string | null;
  destination: string | null;
  statusCode: string | null;
  status: string | null;
  location: string | null;
  here: boolean;
  canGive: boolean;
  place: string | null;
  comment: string | null;
  commentAllowed: boolean;
  history: {label: string; at: string; point: string}[];
}

export interface PointTrip {
  id: string;
  route: string;
  planDepart: string;
  depart: string | null;
  arrive: string | null;
  outgoing: boolean;
  cargo: {id: string; track: string}[];
}

export interface StoragePlace {
  id: string;
  code: string;
  zone: string;
  occupied: boolean;
}

export interface PointData {
  pointId: string;
  name: string;
  points: Choice[];
  cargoTypes: Choice[];
  zones: Choice[];
  clients: PointClient[];
  places: StoragePlace[];
  orders: StaffOrder[];
  trips: PointTrip[];
}

export interface HrData {
  points: Choice[];
  workers: Row[];
  drivers: Row[];
}

export interface PlannedTrip {
  id: string;
  route: string;
  routeName: string;
  driver: string;
  vehicle: string;
  worker: string;
  planDepart: string;
  planArrive: string;
  depart: string | null;
  arrive: string | null;
  capacity: number | null;
  orderIds: string[];
}

export interface TransportData {
  references: Record<ReferenceKind, Row[]>;
  workers: (Choice & {pointId: string})[];
  drivers: Choice[];
  orders: {id: string; track: string; pointId: string; destination: string; weight: number}[];
  trips: PlannedTrip[];
}

export interface DataTable {
  title: string;
  columns: string[];
  numericColumns: boolean[];
  rows: Cell[][];
}

export interface ReportsData {
  reports: DataTable[];
  exchange: {source: string; received: string | null}[];
}

export type StaffCabinet =
  | {role: "point"; data: PointData}
  | {role: "hr"; data: HrData}
  | {role: "transport"; data: TransportData}
  | {role: "economy"; data: ReportsData; tables: Choice[]};
