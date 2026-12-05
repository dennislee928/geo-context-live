
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "app_settings": {
                  Row: {
                    "description": string,"key": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "description": string,"key": string,"value": NonNullable<Json>
                  }
                  Update: {
                    "description"?: string,"key"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"bench_points": {
                  Row: {
                    "id": number,"location": unknown
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"location": unknown
                  }
                  Update: {
                    "id"?: never,"location"?: unknown
                  }
                  Relationships: [
                    
                  ]
                },"daily_rollups": {
                  Row: {
                    "accuracy_coverage": number | null,"computed_at": string,"day": string,"device_id": string,"err_max_m": number | null,"err_mean_m": number | null,"err_median_m": number | null,"err_min_m": number | null,"err_p95_m": number | null,"err_std_m": number | null,"expected_n": number,"geofence_confusion": NonNullable<Json>,"ingest_latency_p50_s": number | null,"ingest_latency_p95_s": number | null,"is_synthetic": boolean,"location_source": string,"n": number,"n_with_reference": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accuracy_coverage"?: number | null,"computed_at"?: string,"day": string,"device_id": string,"err_max_m"?: number | null,"err_mean_m"?: number | null,"err_median_m"?: number | null,"err_min_m"?: number | null,"err_p95_m"?: number | null,"err_std_m"?: number | null,"expected_n": number,"geofence_confusion"?: NonNullable<Json>,"ingest_latency_p50_s"?: number | null,"ingest_latency_p95_s"?: number | null,"is_synthetic": boolean,"location_source": string,"n": number,"n_with_reference": number
                  }
                  Update: {
                    "accuracy_coverage"?: number | null,"computed_at"?: string,"day"?: string,"device_id"?: string,"err_max_m"?: number | null,"err_mean_m"?: number | null,"err_median_m"?: number | null,"err_min_m"?: number | null,"err_p95_m"?: number | null,"err_std_m"?: number | null,"expected_n"?: number,"geofence_confusion"?: NonNullable<Json>,"ingest_latency_p50_s"?: number | null,"ingest_latency_p95_s"?: number | null,"is_synthetic"?: boolean,"location_source"?: string,"n"?: number,"n_with_reference"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "daily_rollups_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"device_nonces": {
                  Row: {
                    "device_id": string,"nonce": string,"received_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "device_id": string,"nonce": string,"received_at"?: string
                  }
                  Update: {
                    "device_id"?: string,"nonce"?: string,"received_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "device_nonces_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"device_status": {
                  Row: {
                    "agent_version": string | null,"cpu_temp_c": number | null,"device_id": string,"load1": number | null,"observed_at": string,"queue_depth": number | null,"uptime_s": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_version"?: string | null,"cpu_temp_c"?: number | null,"device_id": string,"load1"?: number | null,"observed_at": string,"queue_depth"?: number | null,"uptime_s"?: number | null
                  }
                  Update: {
                    "agent_version"?: string | null,"cpu_temp_c"?: number | null,"device_id"?: string,"load1"?: number | null,"observed_at"?: string,"queue_depth"?: number | null,"uptime_s"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "device_status_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"devices": {
                  Row: {
                    "alias": string,"created_at": string,"id": string,"is_active": boolean,"is_synthetic": boolean,"last_seen_at": string | null,"name": string,"public_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alias": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"is_synthetic"?: boolean,"last_seen_at"?: string | null,"name": string,"public_key": string
                  }
                  Update: {
                    "alias"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"is_synthetic"?: boolean,"last_seen_at"?: string | null,"name"?: string,"public_key"?: string
                  }
                  Relationships: [
                    
                  ]
                },"experiment_results": {
                  Row: {
                    "experiment": string,"id": number,"is_synthetic": boolean,"metrics": NonNullable<Json>,"params": NonNullable<Json>,"plan_json": Json | null,"run_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "experiment": string,"id"?: never,"is_synthetic": boolean,"metrics": NonNullable<Json>,"params": NonNullable<Json>,"plan_json"?: Json | null,"run_at"?: string
                  }
                  Update: {
                    "experiment"?: string,"id"?: never,"is_synthetic"?: boolean,"metrics"?: NonNullable<Json>,"params"?: NonNullable<Json>,"plan_json"?: Json | null,"run_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"geofences": {
                  Row: {
                    "area": unknown,"center": unknown,"created_at": string,"device_id": string,"id": number,"is_active": boolean,"name": string,"radius_m": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area"?: unknown,"center": unknown,"created_at"?: string,"device_id": string,"id"?: never,"is_active"?: boolean,"name": string,"radius_m": number
                  }
                  Update: {
                    "area"?: unknown,"center"?: unknown,"created_at"?: string,"device_id"?: string,"id"?: never,"is_active"?: boolean,"name"?: string,"radius_m"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "geofences_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"location_observations": {
                  Row: {
                    "accuracy_radius_m": number | null,"device_id": string,"id": number,"is_synthetic": boolean,"location": unknown,"location_source": string,"observed_at": string,"provider_meta": NonNullable<Json>,"received_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accuracy_radius_m"?: number | null,"device_id": string,"id"?: never,"is_synthetic"?: boolean,"location": unknown,"location_source": string,"observed_at": string,"provider_meta"?: NonNullable<Json>,"received_at"?: string
                  }
                  Update: {
                    "accuracy_radius_m"?: number | null,"device_id"?: string,"id"?: never,"is_synthetic"?: boolean,"location"?: unknown,"location_source"?: string,"observed_at"?: string,"provider_meta"?: NonNullable<Json>,"received_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "location_observations_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"reference_locations": {
                  Row: {
                    "consent_note": string,"device_id": string,"id": number,"label": string,"location": unknown,"valid_from": string,"valid_to": string
                  }
                  ComputedFields: never
                  Insert: {
                    "consent_note": string,"device_id": string,"id"?: never,"label": string,"location": unknown,"valid_from"?: string,"valid_to"?: string
                  }
                  Update: {
                    "consent_note"?: string,"device_id"?: string,"id"?: never,"label"?: string,"location"?: unknown,"valid_from"?: string,"valid_to"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reference_locations_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    }
                  ]
                },"spatial_events": {
                  Row: {
                    "details": NonNullable<Json>,"device_id": string,"event_type": string,"geofence_id": number | null,"id": number,"observation_id": number | null,"occurred_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "details"?: NonNullable<Json>,"device_id": string,"event_type": string,"geofence_id"?: number | null,"id"?: never,"observation_id"?: number | null,"occurred_at": string
                  }
                  Update: {
                    "details"?: NonNullable<Json>,"device_id"?: string,"event_type"?: string,"geofence_id"?: number | null,"id"?: never,"observation_id"?: number | null,"occurred_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spatial_events_device_id_fkey"
      columns: ["device_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spatial_events_geofence_id_fkey"
      columns: ["geofence_id"]
isOneToOne: false
      referencedRelation: "geofences"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spatial_events_observation_id_fkey"
      columns: ["observation_id"]
isOneToOne: false
      referencedRelation: "location_observations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spatial_events_observation_id_fkey"
      columns: ["observation_id"]
isOneToOne: false
      referencedRelation: "public_observations"
      referencedColumns: ["observation_id"]
    }
                  ]
                },"storage_maintenance_log": {
                  Row: {
                    "days_rolled_up": number,"db_size_bytes": number,"effective_used_bytes": number,"high_water_bytes": number,"id": number,"low_water_bytes": number,"method": string,"note": string | null,"oldest_remaining": string | null,"reusable_bytes": number,"rows_deleted": NonNullable<Json>,"run_at": string,"trigger": string
                  }
                  ComputedFields: never
                  Insert: {
                    "days_rolled_up"?: number,"db_size_bytes": number,"effective_used_bytes": number,"high_water_bytes": number,"id"?: never,"low_water_bytes": number,"method": string,"note"?: string | null,"oldest_remaining"?: string | null,"reusable_bytes": number,"rows_deleted"?: NonNullable<Json>,"run_at"?: string,"trigger": string
                  }
                  Update: {
                    "days_rolled_up"?: number,"db_size_bytes"?: number,"effective_used_bytes"?: number,"high_water_bytes"?: number,"id"?: never,"low_water_bytes"?: number,"method"?: string,"note"?: string | null,"oldest_remaining"?: string | null,"reusable_bytes"?: number,"rows_deleted"?: NonNullable<Json>,"run_at"?: string,"trigger"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "public_observations": {
                  Row: {
                    "accuracy_radius_m": number | null,"cell": unknown,"device_alias": string,"distance_km": number | null,"grid_resolution_deg": number | null,"is_synthetic": boolean,"location_source": string,"observation_id": number,"observed_at": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "fn_enforce_storage_budget":
{ Args: { "p_trigger"?: string }; Returns: Json
                           },
"fn_error_stats":
{ Args: { "p_device_id": string,"p_from": string,"p_to": string }; Returns: {
              "accuracy_coverage": number,"err_max_m": number,"err_mean_m": number,"err_median_m": number,"err_min_m": number,"err_p95_m": number,"err_std_m": number,"expected_n": number,"ingest_latency_p50_s": number,"ingest_latency_p95_s": number,"location_source": string,"n": number,"n_with_reference": number
            }[]
                           },
"fn_eval_centers":
{ Args: { "p_ref": unknown }; Returns: {
              "bearing_deg": number,"center": unknown,"offset_m": number
            }[]
                           },
"fn_evaluate_geofence":
{ Args: { "p_observation_id": number }; Returns: number
                           },
"fn_geofence_confusion":
{ Args: { "p_device_id": string,"p_from": string,"p_source"?: string,"p_to": string }; Returns: Json
                           },
"fn_ingest_batch":
{ Args: { "p_device_id": string,"p_items": Json,"p_status"?: Json }; Returns: Json
                           },
"fn_public_geofence_status":
{ Args: { "p_device_alias": string,"p_radius_m": number }; Returns: Json
                           },
"fn_public_telemetry":
{ Args: { "p_device_alias": string,"p_limit"?: number }; Returns: Json
                           },
"fn_reevaluate_events":
{ Args: { "p_device_alias": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"fn_reference_at":
{ Args: { "p_at": string,"p_device_id": string }; Returns: unknown
                           },
"fn_rollup_day":
{ Args: { "p_day": string,"p_force"?: boolean }; Returns: number
                           },
"fn_run_spatial_benchmark":
{ Args: { "p_n_points": number,"p_radius_m": number,"p_repeats"?: number,"p_seed"?: number }; Returns: Json
                           },
"fn_setting":
{ Args: { "p_key": string }; Returns: Json
                           },
"fn_setting_num":
{ Args: { "p_key": string }; Returns: number
                           },
"fn_source_comparison":
{ Args: { "p_device_id": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"fn_spatial_metrics":
{ Args: { "p_device_alias": string,"p_radius_m"?: number,"p_window"?: string }; Returns: Json
                           },
"fn_storage_estimate":
{ Args: Record<PropertyKey, never>; Returns: {
              "db_size_bytes": number,"method": string,"reusable_bytes": number
            }[]
                           },
"fn_storage_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"fn_uncertainty_overlap":
{ Args: { "p_geofence_id": number,"p_observation_id": number }; Returns: {
              "accuracy_radius_m": number,"classification": string,"distance_m": number,"intersects": boolean,"overlap_ratio": number,"utm_srid": number
            }[]
                           },
"fn_utm_srid":
{ Args: { "p_point": unknown }; Returns: number
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
