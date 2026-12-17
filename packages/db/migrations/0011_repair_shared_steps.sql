-- 1. Sample numbers left on a real step after the sample screens were removed: the sample's daily
--    rows (its platforms and its personas) sit next to the real data's rows. Remove them.
-- 2. Steps built in Loupe that share one surface (they were added under the same name and then
--    renamed): each step except the one named like the surface gets a surface of its own, so the
--    next sync gives every step its own numbers instead of adding them up.
DO $$
DECLARE
  r record;
  fresh uuid;
BEGIN
  CREATE TEMP TABLE sample_nodes_11 ON COMMIT DROP AS
    SELECT n.id FROM design_nodes n
    JOIN design_sources s ON s.id = n.source_id
    WHERE s.external_key LIKE 'LoupeDemo%';
  INSERT INTO sample_nodes_11
    SELECT n.id FROM design_nodes n WHERE n.linked_node_id IN (SELECT id FROM sample_nodes_11);

  DELETE FROM surface_metrics sm
  WHERE sm.platform IN ('android', 'ios', 'web')
    AND sm.segment IN ('Salaried', 'Self-employed', 'Student')
    AND NOT EXISTS (
      SELECT 1 FROM mappings m WHERE m.surface_id = sm.surface_id AND m.design_node_id IN (SELECT id FROM sample_nodes_11))
    AND EXISTS (
      SELECT 1 FROM surface_metrics o
      WHERE o.surface_id = sm.surface_id
        AND NOT (o.platform IN ('android', 'ios', 'web') AND o.segment IN ('Salaried', 'Self-employed', 'Student')));

  FOR r IN
    SELECT m.id AS mapping_id, n.name, ps.org_id, ps.project_id
    FROM mappings m
    JOIN design_nodes n ON n.id = m.design_node_id
    JOIN design_sources s ON s.id = n.source_id
    JOIN product_surfaces ps ON ps.id = m.surface_id
    WHERE s.external_key = 'LoupeBoard'
      AND m.label IS NULL
      AND lower(trim(n.name)) <> lower(trim(ps.name))
      AND EXISTS (
        SELECT 1 FROM mappings m2
        JOIN design_nodes n2 ON n2.id = m2.design_node_id
        JOIN design_sources s2 ON s2.id = n2.source_id
        WHERE m2.surface_id = m.surface_id AND m2.id <> m.id AND m2.label IS NULL AND s2.external_key = 'LoupeBoard')
  LOOP
    INSERT INTO product_surfaces (org_id, project_id, name) VALUES (r.org_id, r.project_id, trim(r.name)) RETURNING id INTO fresh;
    UPDATE mappings SET surface_id = fresh WHERE id = r.mapping_id;
  END LOOP;
END $$;
