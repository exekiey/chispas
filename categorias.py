"""Raíces de WordNet por categoría, para usar con palabras_del_tema()."""

ROOTS = {
    # --- Animales y naturaleza ---
    "animales":       ["animal", "fauna"],
    "aves":           ["bird"],
    "peces":          ["fish"],
    "mamiferos":      ["mammal"],
    "reptiles":       ["reptile"],
    "insectos":       ["insect"],
    "plantas":        ["plant", "flora"],
    "arboles":        ["tree"],
    "flores":         ["flower"],
    "clima":          ["weather", "storm", "cloud"],

    # --- Geografía y lugares ---
    "paises":         ["country", "state", "land"],
    "ciudades":       ["city", "town", "metropolis"],
    "capitales":      ["capital", "national_capital"],
    "rios":           ["river", "stream"],
    "montanas":       ["mountain", "peak"],
    "islas":          ["island"],
    "oceanos":        ["ocean", "sea"],
    "lugares":        ["location"],

    # --- Colores ---
    "colores":        ["color", "coloring"],

    # --- Trabajo ---
    "trabajo":        ["worker", "professional", "employee", "craftsman",
                       "occupation", "profession", "employment", "trade",
                       "craft", "career", "vocation"],
    "herramientas":   ["tool", "implement", "utensil"],

    # --- Comida y bebida ---
    "comidas":        ["food", "dish", "meal", "nutrient"],
    "frutas":         ["fruit", "edible_fruit"],
    "verduras":       ["vegetable", "edible_vegetable"],
    "bebidas":        ["beverage", "drink"],
    "alcohol":        ["alcohol", "liquor", "wine", "beer"],
    "carnes":         ["meat", "cut_of_meat"],
    "postres":        ["dessert", "sweet"],

    # --- Deportes y juegos ---
    "deportes":       ["sport", "athletic_game"],
    "futbol":         ["football", "soccer"],
    "baloncesto":     ["basketball"],
    "tenis":          ["tennis"],
    "juegos_mesa":    ["board_game", "game"],
    "juegos_cartas":  ["card_game"],

    # --- Ciencia y tecnología ---
    "planetas":       ["planet"],
    "cuerpos_celestes": ["celestial_body"],
    "elementos":      ["chemical_element", "element"],
    "minerales":      ["mineral", "gem"],
    "metales":        ["metal", "metallic_element"],
    "vehiculos":      ["vehicle", "motor_vehicle", "car", "truck",
                       "ship", "aircraft"],
    "naves":          ["spacecraft", "rocket", "satellite"],
    "inventos":       ["invention", "discovery"],
    "unidades":       ["quantity", "amount"],
    "sustancias":     ["substance"],

    # --- Cultura y ocio ---
    "peliculas":      ["movie", "film"],
    "libros":         ["book", "novel"],
    "musica":         ["music", "song", "composition"],
    "instrumentos":   ["musical_instrument", "instrument"],
    "bailes":         ["dance", "ballroom_dance"],
    "idiomas":        ["language", "tongue", "dialect"],
    "religiones":     ["religion", "faith", "church"],
    "deidades":       ["deity", "god", "goddess"],

    # --- Personas y roles ---
    "escritores":     ["writer", "author", "poet"],
    "pintores":       ["painter", "artist"],
    "musicos":        ["musician", "composer", "singer"],
    "cientificos":    ["scientist", "physicist", "chemist", "biologist"],
    "matematicos":    ["mathematician"],
    "filosofos":      ["philosopher"],
    "politicos":      ["politician", "statesman"],
    "reyes":          ["king", "monarch", "queen"],
    "presidentes":    ["president"],
    "deportistas":    ["athlete", "player"],
    "actores":        ["actor", "actress"],
    "directores":     ["film_director", "director"],
    "personas":       ["person"],

    # --- Objetos cotidianos ---
    "ropa":           ["clothing", "garment", "apparel"],
    "calzado":        ["footwear", "shoe", "boot"],
    "muebles":        ["furniture", "furnishing"],
    "electrodomesticos": ["appliance", "home_appliance"],
    "juguetes":       ["toy", "plaything"],
    "joyas":          ["jewelry", "gem"],
    "artefactos":     ["artifact"],

    # --- Tiempo y conceptos ---
    "tiempo":         ["time"],
    "eventos":        ["event", "happening"],
    "estados":        ["state", "condition"],
    "atributos":      ["attribute", "property"],
}