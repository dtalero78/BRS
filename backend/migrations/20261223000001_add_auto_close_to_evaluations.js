/**
 * Cierre automático opcional de una evaluación al pasar su fecha de cierre.
 * Default false: ninguna evaluación existente cambia de comportamiento.
 * El cierre manual usa el status 'completed', que ya existe en la CHECK.
 */
exports.up = async function (knex) {
  const has = await knex.schema.hasColumn('evaluations', 'auto_close');
  if (!has) {
    await knex.schema.alterTable('evaluations', (t) => {
      t.boolean('auto_close').notNullable().defaultTo(false);
    });
  }
};

exports.down = async function (knex) {
  const has = await knex.schema.hasColumn('evaluations', 'auto_close');
  if (has) {
    await knex.schema.alterTable('evaluations', (t) => {
      t.dropColumn('auto_close');
    });
  }
};
