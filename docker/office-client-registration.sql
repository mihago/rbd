CREATE OR REPLACE FUNCTION logistics_setup.reject_office_client_registration() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION USING ERRCODE = '42501',
        MESSAGE = 'Регистрация клиентов доступна в логистических пунктах';
END;
$$;

CREATE OR REPLACE TRIGGER clients_register_at_points
    BEFORE INSERT ON logistics.clients
    FOR EACH STATEMENT EXECUTE FUNCTION logistics_setup.reject_office_client_registration();
