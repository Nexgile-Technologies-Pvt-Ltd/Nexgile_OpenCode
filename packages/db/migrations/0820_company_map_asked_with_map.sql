-- PRV-2 (#2477): a question of Ask can be counted with the names of the company map, over as many sources as it needs (apps/platform-api/src/company-map/ask/with-map.ts). Then no connection is
-- its own: plan has "isMap" and connection_id is null. Every other plan still has its connection, and there is none without a plan.
--
-- Expand only: two checks that allow more. The release before this one writes no such plan; one that it finds has no connection for it, so it works the question out anew.
alter table company_map_asked drop constraint company_map_asked_check3;
alter table company_map_asked add constraint company_map_asked_plan_way_check check (case when plan is null then connection_id is null else (connection_id is null) = (plan ? 'isMap') end) not valid;
alter table company_map_asked validate constraint company_map_asked_plan_way_check;

alter table company_map_measured drop constraint company_map_measured_check1;
alter table company_map_measured add constraint company_map_measured_plan_way_check check (case when plan is null then connection_id is null else (connection_id is null) = (plan ? 'isMap') end) not valid;
alter table company_map_measured validate constraint company_map_measured_plan_way_check;
